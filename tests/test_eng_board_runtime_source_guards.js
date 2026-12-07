const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');

const read = (path) => fs.readFileSync(path, 'utf8');

const dashboard = read('frontend/src/dashboard.jsx');
const dashboardRuntime = read('frontend/src/dashboardRuntime.js');
const boardView = read('frontend/src/eng/EngBoardView.jsx');
const engView = read('frontend/src/eng/EngView.jsx');
const strictIntegration = read('frontend/src/eng/useStrictEngBoardIntegration.js');
const sharedConfigSave = read('frontend/src/settings/useSharedConfigSave.js');

test('dashboard wires Board loading, error, and retry state to EngBoardView', () => {
    const mount = dashboard.slice(dashboard.indexOf('<EngBoardView'), dashboard.indexOf('/>', dashboard.indexOf('<EngBoardView')));
    assert.match(mount, /\{\.\.\.engBoardDataProps\}/);
    assert.match(dashboard, /const sprintCatalogWarning = sprintError && sprintCatalogState\.validatedSnapshot/);
    assert.match(dashboard, /const displayedEngError = sprintCatalogWarning \? error : \(sprintError \|\| error\);/);
    assert.match(dashboard, /const retryEngLoad = sprintError \? \(\) => loadSprints\(true\) : fetchTasks;/);
    assert.match(strictIntegration, /loading: active \? owner\.data\.status === 'loading' : legacyLoading/);
    assert.match(strictIntegration, /onRetry: active \? owner\.data\.retry : legacyRetry/);
    assert.match(boardView, /<LoadingState[\s\S]*title="Loading tasks"/);
    assert.match(boardView, /Array\.isArray\(strictColumns\)[\s\S]*'Refreshing retained Jira work\.' : 'Refreshing Jira sprint work\.'/);
    assert.match(boardView, /className="error"[\s\S]*<button onClick=\{onRetry\}>Retry<\/button>/);
    assert.ok(
        boardView.lastIndexOf('React.use') < boardView.indexOf('if (loading && (!hasStrictContent'),
        'All Board hooks must precede loading/error early returns',
    );
});

test('required sprint refreshes queue behind active discovery while Retry clicks deduplicate', () => {
    assert.match(dashboardRuntime, /if \(forceRefresh && activeRequestKind === 'ordinary'\)/);
    assert.match(dashboardRuntime, /if \(observer\?\.promise\) observer\.promise\.then\(queued\.resolve, queued\.reject\);/);
    assert.match(sharedConfigSave, /if \(boardAffectingAdminSave && nextAdminSettingsGate\.status === 'clear'\) await loadSprints\(false\);/);
    assert.match(dashboard, /const retryEngLoad = sprintError \? \(\) => loadSprints\(true\) : fetchTasks;/);
    const refreshHandler = dashboard.slice(
        dashboard.indexOf('const refreshActiveViewFromJira'),
        dashboard.indexOf('const manualRefreshDisabled'),
    );
    assert.match(refreshHandler, /loadSprints\(true, \{ queueIfBusy: true \}\);/);
});

test('Board story export comes from stories inside filtered Board epic groups', () => {
    assert.match(dashboard, /const boardJiraStoryKeys = React\.useMemo\(/);
    assert.match(dashboard, /boardEpicGroupsFiltered\.flatMap\(group => group\.tasks \|\| \[\]\)/);
    const selector = dashboard.slice(
        dashboard.indexOf('const activeJiraExportStoryKeys'),
        dashboard.indexOf('const epmDependencyTasks'),
    );
    assert.match(selector, /if \(selectedView === 'epm'\) return epmJiraStoryKeys;/);
    // Scenario export keys follow the EPM Scenario surface flag and win over the EPM branch.
    assert.match(selector, /if \(scenarioSurfaceActive\) return scenarioJiraStoryKeys;/);
    assert.doesNotMatch(selector, /scenarioActive\b/);
    assert.ok(selector.indexOf('return scenarioJiraStoryKeys') < selector.indexOf('return epmJiraStoryKeys'), 'Scenario keys must be chosen before the EPM branch');
    assert.doesNotMatch(selector, /if \(showScenario\) return scenarioJiraStoryKeys;/);
    assert.match(selector, /if \(showBoard\) return boardJiraStoryKeys;/);
    assert.match(selector, /return visibleTaskJiraStoryKeys;/);
});

test('sticky Catch Up Clear all uses the narrow facet reset while empty state keeps the broad reset', () => {
    assert.match(dashboard, /const clearEngFacetFilters = React\.useCallback\(\(\) => resetEngFacetFilters\(/);
    const mount = dashboard.slice(dashboard.indexOf('<EngView'), dashboard.indexOf('<IssueCardContext.Provider'));
    assert.match(dashboard.slice(dashboard.indexOf('<EngFilterControls'), dashboard.indexOf('/>', dashboard.indexOf('<EngFilterControls'))), /onClearFacets=\{clearEngFacetFilters\}/);
    assert.match(mount, /onClearFilters=\{clearEngFilters\}/);
    assert.match(read('frontend/src/eng/EngFilterControls.jsx'), /onClearAll=\{onClearFacets\}/);
    assert.match(engView, /hasNoVisibleTasks && onClearFilters \? onClearFilters : onRetry/);
});

test('dead statusWorkItems plumbing is absent from production and the composer harness', () => {
    for (const path of [
        'frontend/src/dashboard.jsx',
        'frontend/src/settings/GroupBoardsTab.jsx',
        'frontend/src/settings/GroupBoardSettings.jsx',
        'tests/ui/group_board_composer_harness.jsx',
    ]) {
        assert.doesNotMatch(read(path), /statusWorkItems|REFERENCE_STATUS_WORK_ITEMS/, `${path} must not thread synthetic status counts`);
    }
});
