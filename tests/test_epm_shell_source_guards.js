const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const { readOwnerSource } = require('./frontend_source_helpers');

const dashboardPath = path.join(__dirname, '..', 'frontend', 'src', 'dashboard.jsx');
const epmApiPath = path.join(__dirname, '..', 'frontend', 'src', 'api', 'epmApi.js');
const epmViewDataPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'useEpmViewData.js');
const epmControlsPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmControls.jsx');
const epmViewPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmView.jsx');
const epmRollupPanelPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmRollupPanel.jsx');
const helperPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'epmProjectUtils.mjs');
const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
const epmApiSource = fs.existsSync(epmApiPath) ? fs.readFileSync(epmApiPath, 'utf8') : '';
const epmViewDataSource = fs.existsSync(epmViewDataPath) ? fs.readFileSync(epmViewDataPath, 'utf8') : '';
const epmControlsSource = fs.existsSync(epmControlsPath) ? fs.readFileSync(epmControlsPath, 'utf8') : '';
const epmViewSource = fs.existsSync(epmViewPath) ? fs.readFileSync(epmViewPath, 'utf8') : '';
const epmRollupPanelSource = fs.readFileSync(epmRollupPanelPath, 'utf8');
const helperSource = fs.readFileSync(helperPath, 'utf8');

function countOccurrences(source, needle) {
    return (source.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
}

function getSnippetBetween(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    assert.notStrictEqual(start, -1, `Expected start marker ${startMarker}`);
    const end = source.indexOf(endMarker, start);
    assert.notStrictEqual(end, -1, `Expected end marker ${endMarker}`);
    return source.slice(start, end);
}

test('dashboard source includes the EPM shell project picker and ENG gating hooks', () => {
    assert.ok(fs.existsSync(epmControlsPath), 'Expected EPM controls component');
    assert.ok(fs.existsSync(epmViewPath), 'Expected EPM view component');
    assert.ok(helperSource.includes('filterEpmProjectsForTab'), 'Expected filterEpmProjectsForTab in epmProjectUtils.mjs');
    assert.ok(helperSource.includes('getEpmProjectDisplayName'), 'Expected getEpmProjectDisplayName in epmProjectUtils.mjs');
    assert.ok(helperSource.includes("String(tab || 'active')"), 'Expected active tab defaulting in epmProjectUtils.mjs');
    assert.ok(epmViewDataSource.includes('const selectedEpmProject = visibleEpmProjects.find((project) => getEpmProjectIdentity(project) === epmSelectedProjectId) || null;'), 'Expected selectedEpmProject derivation in useEpmViewData.js');
    assert.ok(
        countOccurrences(dashboardSource + epmControlsSource + epmViewDataSource + epmRollupPanelSource, 'getEpmProjectDisplayName(') >= 4,
        'Expected EPM project display name helper across focus and all-project render paths'
    );
    assert.ok(epmControlsSource.includes('getEpmProjectDisplayName(project)'), 'Expected project picker display name helper in EpmControls.jsx');
    assert.ok(epmViewDataSource.includes("setEpmSelectedProjectId('')"), 'Expected invalid EPM selection clearing in useEpmViewData.js');
    assert.ok(dashboardSource.includes('epmSelectedProjectId'), 'Expected epmSelectedProjectId in dashboard.jsx');
    assert.ok(dashboardSource.includes('setEpmSelectedProjectId'), 'Expected setEpmSelectedProjectId in dashboard.jsx');
    assert.ok(dashboardSource.includes("import { EpmControls } from './epm/EpmControls.jsx';"), 'Expected dashboard to import EpmControls');
    assert.ok(dashboardSource.includes("import { EpmView } from './epm/EpmView.jsx';"), 'Expected dashboard to import EpmView');
    assert.ok(dashboardSource.includes('<EpmControls'), 'Expected dashboard to render EpmControls');
    assert.ok(dashboardSource.includes('<EpmView'), 'Expected dashboard to render EpmView');
    assert.ok(!dashboardSource.includes('const renderEpmProjectPicker = () =>'), 'Expected dashboard not to own EPM project picker renderer');
    assert.ok(!dashboardSource.includes('const renderEpmTabs = () =>'), 'Expected dashboard not to own EPM tabs renderer');
    assert.ok(
        dashboardSource.includes("const shouldRenderIssueDependencies = (selectedView === 'eng' || selectedView === 'epm') && showDependencies"),
        'Expected ENG and EPM dependency rendering in dashboard.jsx'
    );
    assert.ok(dashboardSource.includes("selectedView === 'eng' && showPlanning"), 'Expected ENG-only planning gating in dashboard.jsx');
    assert.ok(dashboardSource.includes("selectedView === 'eng' && showStats"), 'Expected ENG-only stats gating in dashboard.jsx');
    assert.ok(!dashboardSource.includes("selectedView === 'eng' && showScenario"), 'ENG Scenario mount is removed; Scenario mounts only through the EPM scenarioSlot');
});

test('compact EPM sticky controls keep project picker but omit settings and state tabs', () => {
    const compactEpmControls = getSnippetBetween(
        dashboardSource,
        "{shouldUseEpmSprint(epmTab) && renderSprintControl('compact')}",
        '<div className="compact-sticky-header-search">'
    );

    assert.ok(epmControlsSource.includes('showStateControl = true'), 'Expected EpmControls to support hiding state tabs by surface');
    assert.ok(epmControlsSource.includes('{showStateControl && renderEpmTabs()}'), 'Expected EpmControls to hide EPM state tabs when requested');
    assert.ok(
        compactEpmControls.includes("renderEpmControls('compact', { showProjectPicker: true, showStateControl: false })"),
        'Expected compact EPM sticky controls to render the Project picker and hide state tabs'
    );
    assert.ok(epmControlsSource.includes('{renderEpmProjectCollapseAllButton?.(surface)}'), 'Expected EpmControls to keep the collapse-all action on each surface');
    assert.ok(!compactEpmControls.includes('Open EPM settings'), 'Expected compact EPM sticky controls to omit the settings gear');
    assert.ok(compactEpmControls.includes('renderEpmSurfaceControl()'), 'Expected compact EPM sticky controls to carry the Projects/Scenario switch');
});

test('EPM Scenario headers show Sprint, Group, Team and the switch, and none of the Projects-only controls', () => {
    const mainScenarioHeader = getSnippetBetween(dashboardSource, 'scenarioSurfaceActive ? (\n                                        <>\n                                            {renderSprintControl(\'main\')}', '</>\n                                    ) : (');
    assert.ok(mainScenarioHeader.includes("renderGroupControl('main')") && mainScenarioHeader.includes("renderTeamControl('main')") && mainScenarioHeader.includes('renderEpmSurfaceControl()'), 'Expected the main Scenario header to render Sprint, Group, Team and the switch');
    assert.ok(!mainScenarioHeader.includes('renderEpmControls'), 'Expected the main Scenario header to omit the Project picker, Sort, Sub-goals, collapse-all and state tabs');
    const compactScenarioHeader = getSnippetBetween(dashboardSource, ') : scenarioSurfaceActive ? (', ') : (\n                                        <>\n                                            {shouldUseEpmSprint(epmTab) && renderSprintControl(\'compact\')}');
    assert.ok(compactScenarioHeader.includes("renderTeamControl('compact')") && compactScenarioHeader.includes('renderEpmSurfaceControl()'), 'Expected the compact Scenario header to render Sprint, Team and the switch');
    assert.ok(!compactScenarioHeader.includes('renderGroupControl') && !compactScenarioHeader.includes('renderEpmControls'), 'Expected the compact Scenario header to omit Group and the Projects-only controls');
});

test('dashboard source wires EPM rollup loading and metadata-only rendering', () => {
    assert.ok(fs.existsSync(epmViewDataPath), 'Expected useEpmViewData.js to own EPM view data state');
    assert.ok(epmViewDataSource.includes("if (selectedView !== 'epm') return;"), 'Expected EPM-only project loading effect in useEpmViewData.js');
    assert.ok(epmViewDataSource.includes('const payload = await fetchEpmProjects(backendUrl, { tab, subGoalKeys: runtimeEpmSubGoalKeys, signal: readController.signal, suppressAbortResult: true });'), 'Expected EPM hook to load EPM projects through tab and sub-goal scoped wrapper');
    assert.ok(epmApiSource.includes('const query = params.toString();'), 'Expected EPM projects wrapper to build tab query string');
    assert.ok(epmApiSource.includes('const url = query ? `${backendUrl}/api/epm/projects?${query}` : `${backendUrl}/api/epm/projects`;'), 'Expected EPM projects wrapper to preserve scoped and unscoped project URLs');
    assert.ok(epmApiSource.includes("getEpmJson(url, 'EPM projects', {"), 'Expected EPM projects fetch to use the tab-scoped wrapper URL');
    assert.ok(epmApiSource.includes("apiSurface: 'epm_projects'"), 'Expected EPM projects fetch to keep analytics scoped to the API wrapper');
    assert.ok(epmApiSource.includes('export function fetchEpmConfigurationProjects(backendUrl, draftConfig, options = {}) {'), 'Expected EPM configuration project loader');
    assert.ok(epmApiSource.includes('const refreshParam = forceRefresh ? \'?refresh=true\' : \'\';'), 'Expected project configuration refresh query support');
    assert.ok(epmApiSource.includes('postJson(`${backendUrl}/api/epm/projects/configuration${refreshParam}`'), 'Expected configuration fetch endpoint');
    assert.ok(!epmApiSource.includes('/api/epm/projects/preview'), 'EPM settings must not call preview endpoint');
    assert.ok(epmViewDataSource.includes("if (epmTab === 'active' && !selectedSprint) {"), 'Expected Active EPM sprint guard in useEpmViewData.js');
    assert.ok(epmViewDataSource.includes('setEpmRollupTree(null);'), 'Expected Active EPM sprint guard to clear rollup tree');
    assert.ok(epmViewDataSource.includes('setEpmRollupLoading(false);'), 'Expected Active EPM sprint guard to stop rollup loading');
    assert.ok(epmViewDataSource.includes('fetchEpmProjectRollup(backendUrl, currentProjectId'), 'Expected useEpmViewData.js to fetch project-scoped EPM rollup through wrapper');
    assert.ok(epmApiSource.includes('/api/epm/projects/${encodeURIComponent(projectId)}/rollup?${params.toString()}'), 'Expected project-scoped EPM rollup fetch in epmApi.js');
    assert.ok(epmViewDataSource.includes("currentProject.matchState === 'metadata-only'"), 'Expected metadata-only branch in useEpmViewData.js');
    assert.ok(epmViewSource.includes('title="Loading EPM settings"'), 'Expected EPM loading settings branch in EpmView.jsx');
    assert.ok(epmViewSource.includes('title="Loading EPM projects"'), 'Expected EPM project loading branch in EpmView.jsx');
    assert.ok(epmViewSource.includes('title="Project unavailable"'), 'Expected EPM unavailable project branch in EpmView.jsx');
    assert.ok(epmViewSource.includes('<EpmRollupPanel'), 'Expected EpmView to render EpmRollupPanel');
    assert.ok(epmRollupPanelSource.includes('Open in Jira Home'), 'Expected Jira Home CTA copy in EpmRollupPanel.jsx');
    assert.ok(epmRollupPanelSource.includes('Open Settings'), 'Expected settings CTA helper copy in EpmRollupPanel.jsx');
    assert.ok(dashboardSource.includes("selectedView === 'eng' && !showBoard && !showMyTeam && !isCompletedSprintSelected"), 'Expected capacity shell to stay ENG-only and off the board');
    assert.ok(dashboardSource.includes("selectedView === 'eng' ? ("), 'Expected compact sticky controls to branch by view');
});

test('dashboard source wires EPM runtime sub-goal narrowing through controls and API wrappers', () => {
    assert.ok(helperSource.includes('export function normalizeEpmScopeSubGoalKeys'), 'Expected shared sub-goal key normalization');
    assert.ok(epmControlsSource.includes('<ControlField label="Sub-goals"'), 'Expected EPM sub-goal narrowing control');
    assert.ok(epmControlsSource.includes('selectedEpmSubGoalKeys'), 'Expected EPM controls to receive runtime selected sub-goal keys');
    assert.ok(dashboardSource.includes('epmSubGoalFilterDropdownRefs'), 'Expected dashboard to own EPM sub-goal dropdown refs');
    assert.ok(epmViewDataSource.includes('const [epmSelectedSubGoalKeys, setEpmSelectedSubGoalKeys] = useState([]);'), 'Expected hook to own runtime EPM sub-goal filter state');
    assert.ok(epmViewDataSource.includes('const runtimeEpmSubGoalKeys = React.useMemo(') && epmViewDataSource.includes('getRuntimeEpmSubGoalKeys(epmSelectedSubGoalKeys, normalizedSavedEpmSubGoalKeys)'), 'Expected hook to compute narrowing keys');
    assert.ok(epmApiSource.includes('appendEpmSubGoalKeysParam(params, subGoalKeys)'), 'Expected API wrappers to append subGoalKeys when narrowing');
    assert.ok(epmViewDataSource.includes('subGoalKeys: runtimeEpmSubGoalKeys'), 'Expected project and rollup fetches to pass runtime sub-goal keys');
});

test('dashboard source protects EPM selection during project loads and refreshes EPM data after save', () => {
    assert.ok(epmViewDataSource.includes('const epmProjectsPendingSelectionRef = useRef(false);'), 'Expected a pending EPM project-load ref in the EPM hook');
    assert.ok(epmViewDataSource.includes('if (epmProjectsPendingSelectionRef.current) return;'), 'Expected selection clearing to wait for project loading');
    assert.ok(readOwnerSource(['frontend/src/settings/useEpmSettings.js'], { anchor: 'export function useEpmSettings(' }).includes('await refreshEpmProjects();'), 'Expected EPM config save to refresh project metadata');
    assert.ok(dashboardSource.includes('getEpmViewActions: () => ({ refreshEpmProjects, setEpmProjects, setEpmProjectsError }),'), 'Expected the EPM settings hook to reach the EPM view refresh through a handler-only getter');
});

test('dashboard source adds EPM rollup loading state and refresh-button branching', () => {
    assert.ok(epmViewDataSource.includes('const [epmRollupLoading, setEpmRollupLoading] = useState(false);'), 'Expected EPM rollup loading state in the EPM hook');
    assert.ok(epmViewDataSource.includes('setEpmRollupLoading(true);'), 'Expected EPM rollup request start loading state');
    assert.ok(epmViewDataSource.includes('setEpmRollupTree(null);'), 'Expected EPM rollup to clear before reload');
    assert.ok(dashboardSource.includes("if (selectedView === 'epm') {"), 'Expected refresh button EPM branch');
    assert.ok(dashboardSource.includes('void recordExplicitRefresh(refreshEpmView());'), 'Expected refresh button to record the EPM refresh path');
    assert.ok(dashboardSource.includes("const manualRefreshDisabled = connectionRecoveryBlocksRefresh || (selectedView === 'eng'")
        && dashboardSource.includes(': loading || groupsLoading || groupPreferences.onboardingRequired)')
        && dashboardSource.includes(': (epmProjectsLoading || epmRollupLoading));'),
    'Expected refresh button disable logic to preserve the EPM branch while allowing Board-owned loading');
    assert.ok(dashboardSource.includes('disabled={manualRefreshDisabled}'), 'Expected refresh button to consume the shared disable expression');
});

test('dashboard delegates EPM view data state to useEpmViewData', () => {
    assert.ok(fs.existsSync(epmViewDataPath), 'Expected EPM view data hook file');
    assert.ok(dashboardSource.includes("import { useEpmViewData } from './epm/useEpmViewData.js';"), 'Expected dashboard to import useEpmViewData');
    assert.ok(dashboardSource.includes('useEpmViewData({'), 'Expected dashboard to call useEpmViewData');
    assert.ok(epmViewDataSource.includes('export function useEpmViewData({'), 'Expected named EPM view data hook export');
    assert.ok(epmViewDataSource.includes('epmTab,') && epmViewDataSource.includes('setEpmTab,'), 'Expected hook to return EPM tab state');
    assert.ok(epmViewDataSource.includes('epmSelectedProjectId,') && epmViewDataSource.includes('setEpmSelectedProjectId,'), 'Expected hook to return selected project state');
    assert.ok(epmViewDataSource.includes('refreshEpmProjects,') && epmViewDataSource.includes('refreshEpmRollup,') && epmViewDataSource.includes('refreshEpmView,'), 'Expected hook to return EPM refresh functions');
    assert.ok(!dashboardSource.includes('fetchEpmAllProjectsRollup(BACKEND_URL'), 'Expected dashboard not to fetch all-project EPM rollups directly');
    assert.ok(!dashboardSource.includes('fetchEpmProjectRollup(BACKEND_URL'), 'Expected dashboard not to fetch project EPM rollups directly');
});
