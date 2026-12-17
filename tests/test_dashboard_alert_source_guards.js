const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readOwnerSource } = require('./frontend_source_helpers');

const dashboardPath = path.join(__dirname, '..', 'frontend', 'src', 'dashboard.jsx');
const issueCardPath = path.join(__dirname, '..', 'frontend', 'src', 'issues', 'IssueCard.jsx');
const issueViewUtilsPath = path.join(__dirname, '..', 'frontend', 'src', 'issues', 'issueViewUtils.js');
const engViewPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'EngView.jsx');
const engSprintDataPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'useEngSprintData.js');
const engTaskUtilsPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'engTaskUtils.js');
const engAlertsPanelPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'EngAlertsPanel.jsx');
const engWorkHierarchyPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'engWorkHierarchy.js');
const planPath = path.join(__dirname, '..', 'docs', 'plans', 'DONE-defer-eng-alert-loading.md');
const stylesDir = path.join(__dirname, '..', 'frontend', 'src', 'styles');
const cssImportPattern = /@import\s+["'](.+?)["'];/;

test('returning to a cached group can load dependencies after cancelling another group', async () => {
    const source = fs.readFileSync(dashboardPath, 'utf8');
    const cleanupBody = source.match(/return \(\) => \{(\s*measuredLoad\.cancel\(\);[\s\S]*?)\n\s*\};/)[1];
    const dependencyStart = source.indexOf('if (!showDependencies && !showBlockedAlert) {');
    const dependencyBody = source.slice(dependencyStart, source.indexOf('}, [', dependencyStart));
    let cancellations = 0;
    let aborts = 0;
    const measuredLoad = { primaryReady: false, cancel() { cancellations++; } };
    const activePerformanceLoadRef = { current: measuredLoad };
    const groupLoadVersionRef = { current: 1 };
    new Function('measuredLoad', 'activePerformanceLoadRef', 'groupLoadVersionRef', 'abortSprintFetches', cleanupBody)(
        measuredLoad, activePerformanceLoadRef, groupLoadVersionRef, () => { aborts++; }
    );
    // Restoring cached group data skips creating another measurement. Its dependency
    // effect must therefore work with the reference left by the previous cleanup.
    const requests = [];
    const context = {
        showDependencies: true, showBlockedAlert: false, selectedView: 'eng', selectedSprint: '7',
        lastLoadedSprintRef: { current: '7' }, tasksFetched: true, productTasksLoading: false,
        techTasksLoading: false, epmRollupLoading: false, dependencyKeySignature: 'SYNTHETIC-1',
        activePerformanceLoadRef, setDependencyData() {},
        fetchDependencies: async keys => { requests.push(keys); return 'applied'; },
    };
    new Function(...Object.keys(context), dependencyBody)(...Object.values(context));
    await Promise.resolve();
    assert.ok(cancellations > 0);
    assert.equal(aborts, 1);
    assert.equal(groupLoadVersionRef.current, 2);
    assert.deepEqual(requests, [['SYNTHETIC-1']], 'cancelled telemetry must not suppress cached-group dependencies');
});

function readCssWithImports(relativePath, seen = new Set()) {
    const normalizedPath = relativePath.split(path.sep).join('/');
    assert.equal(seen.has(normalizedPath), false, `CSS import cycle detected at ${normalizedPath}`);
    seen.add(normalizedPath);
    const source = fs.readFileSync(path.join(stylesDir, normalizedPath), 'utf8');
    return source.split(/(?<=\n)/).map(line => {
        const match = line.match(cssImportPattern);
        if (!match) return line;
        const nestedPath = path.posix.normalize(path.posix.join(path.posix.dirname(normalizedPath), match[1]));
        return readCssWithImports(nestedPath, new Set(seen));
    }).join('');
}

function loadIssueViewUtils() {
    assert.equal(fs.existsSync(issueViewUtilsPath), true, 'Expected shared issueViewUtils helper module');
    const source = fs.readFileSync(issueViewUtilsPath, 'utf8')
        .replaceAll('export function ', 'function ');
    return new Function(`${source}; return { normalizeIssueStatus, getIssueStatusClassName, getIssueTeamLabel, formatPriorityShort };`)();
}

test('dashboard alert logic does not redeclare epicMatchesSelectedSprint locally', () => {
    const source = fs.readFileSync(dashboardPath, 'utf8');

    assert.equal(
        source.includes('const epicMatchesSelectedSprint = (epic, epicStories) => {'),
        false
    );
});

test('ENG alert loading is deferred until visible tasks finish and gated to Catch Up', () => {
    const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
    const sprintDataSource = fs.readFileSync(engSprintDataPath, 'utf8');

    assert.match(
        sprintDataSource,
        /const loadAlertEpics = async[\s\S]*purpose: 'alerts'[\s\S]*useLoading: false[\s\S]*setErrorOnFailure: false/
    );
    assert.match(
        dashboardSource,
        /const isCatchUpMode = selectedView === 'eng'\s*&& !showPlanning\s*&& !showStats\s*&& !showBoard\s*&& !showMyTeam;/
    );

    const primaryLoadEffect = dashboardSource.slice(
        dashboardSource.indexOf('// Load tasks when sprint changes (team is filtered client-side)'),
        dashboardSource.indexOf('const fetchMissingPlanningInfo = async')
    );
    assert.doesNotMatch(primaryLoadEffect, /fetchMissingPlanningInfo\(/);

    const alertLoadEffectStart = dashboardSource.indexOf('const alertLoadSignature =');
    assert.notEqual(alertLoadEffectStart, -1, 'Expected a dedicated Catch Up alert loading effect');
    const alertLoadEffect = dashboardSource.slice(
        dashboardSource.lastIndexOf('useEffect(() => {', alertLoadEffectStart),
        dashboardSource.indexOf('}, [', alertLoadEffectStart)
    );
    assert.match(alertLoadEffect, /if \(!isCatchUpMode\) return;/);
    assert.match(alertLoadEffect, /if \(!selectedSprintInfo\) return;/);
    assert.match(alertLoadEffect, /if \(productTasksLoading \|\| techTasksLoading\) return;/);
    assert.match(alertLoadEffect, /const alertController = new AbortController\(\)/);
    assert.match(alertLoadEffect, /const shouldApplyAlertResult = \(\) => catchUpAlertVersionRef\.current === alertCohortVersion;/);
    assert.match(alertLoadEffect, /loadAlertEpics\(\{ forceRefresh: forceAlertRefresh, shouldApplyResult: shouldApplyAlertResult, signal: alertController\.signal \}\)\.then\(/);
    assert.match(alertLoadEffect, /fetchMissingPlanningInfo\(selectedSprint, \{ shouldApplyResult: shouldApplyAlertResult, signal: alertController\.signal \}\);/);
    assert.match(alertLoadEffect, /loadReadyToCloseProductTasks\(\{ forceRefresh: forceAlertRefresh, shouldApplyResult: shouldApplyAlertResult, signal: alertController\.signal \}\);/);
    assert.match(alertLoadEffect, /loadReadyToCloseTechTasks\(\{ forceRefresh: forceAlertRefresh, shouldApplyResult: shouldApplyAlertResult, signal: alertController\.signal \}\);/);
    assert.match(alertLoadEffect, /fetchBacklogEpics\('product', \{ signal: alertController\.signal \}\)/);
    assert.match(alertLoadEffect, /fetchBacklogEpics\('tech', \{ signal: alertController\.signal \}\)/);
    assert.match(alertLoadEffect, /if \(cancelled \|\| !shouldApplyAlertResult\(\)\) return;/);
    assert.match(alertLoadEffect, /alertController\.abort\(\)/);
    assert.match(
        dashboardSource,
        /const catchUpAlertScopeKey = `\$\{activeGroupId\}::\$\{activeGroupTeamIds\.join\('\|'\)\}::\$\{selectedSprint\}::\$\{selectedSprintInfo\?\.name \|\| ''\}::\$\{selectedSprintInfo\?\.state \|\| ''\}`;/
    );
    assert.match(alertLoadEffect, /const alertLoadSignature = catchUpAlertScopeKey;/);
    assert.match(
        dashboardSource,
        /\}, \[isCatchUpMode,[^\]]*selectedSprintInfo\?\.name,[^\]]*selectedSprintInfo\?\.state,[^\]]*catchUpAlertRefreshNonce[^\]]*\]\);/
    );
    assert.match(
        alertLoadEffect,
        /catchUpAlertVersionRef\.current === alertCohortVersion[\s\S]*catchUpAlertLoadRef\.current === alertLoadSignature[\s\S]*catchUpAlertLoadRef\.current = '';/,
        'Effect cleanup must clear only its own matching signature so Catch Up re-entry can replace the invalidated cohort'
    );

    assert.match(
        dashboardSource,
        /alertsPanel=\{isCatchUpMode \? \([\s\S]*<EngAlertsPanel[\s\S]*\) : null\}/
    );
    assert.equal(
        (dashboardSource.match(/loadReadyToCloseProductTasks\(\{/g) || []).length,
        1,
        'Ready-to-close refreshes must start only from the deferred Catch Up alert effect'
    );
    assert.match(
        dashboardSource,
        /const rearmCatchUpAlerts = \(\) => \{\s*planningAlertsDirtyRef\.current = false;\s*catchUpAlertLoadRef\.current = '';\s*catchUpAlertForceRefreshRef\.current = true;\s*catchUpAlertVersionRef\.current \+= 1;\s*setCatchUpAlertRefreshNonce\(value => value \+ 1\);\s*\};/
    );
    const assignee = dashboardSource.slice(dashboardSource.indexOf('const invalidateEngIssueFieldSources'), dashboardSource.indexOf("} else if (field === 'customfield_10004'", dashboardSource.indexOf('const invalidateEngIssueFieldSources')));
    assert.match(assignee, /if \(sourceSurface === 'my_team'\) rearmCatchUpAlerts\(\);\s*else if \(outcome !== 'unknown'\) invalidateAlertsAfterEdit\(\{ keys: \[issueKey\], field, role \}\);/);
    assert.equal(assignee.match(/rearmCatchUpAlerts/g)?.length, 1);
    assert.match(dashboardSource, /if \(field === 'assignee'\) \{\s*if \(!isCatchUpMode \|\| !epicRefresh.recheckAlertsForEdit\(\{ keys, field, role \}\).handled\) planningAlertsDirtyRef.current = true;\s*return;/);
    // Status and priority edits no longer hand the department rearm to the hooks; one function picks the scoped re-check or the rearm.
    assert.equal((dashboardSource.match(/onAlertDataInvalidated: rearmCatchUpAlerts/g) || []).length, 0);
    assert.equal(dashboardSource.split("onAlertDataInvalidated: ({ keys } = {}) => invalidateAlertsAfterEdit({ keys, field: 'status' }),").length - 1, 1);
    assert.equal(dashboardSource.split("onAlertDataInvalidated: ({ keys } = {}) => invalidateAlertsAfterEdit({ keys, field: 'priority' }),").length - 1, 1);
    assert.match(
        dashboardSource,
        /const invalidateAlertsAfterEdit = \(\{ keys, field, role \}\) => \{\s*if \(!keys\?\.length\) return;[\s\S]*?if \(statusTransitionSourceSurface === 'planning'\) \{ if \(field === 'status'\) planningAlertsDirtyRef\.current = true; return; \}\s*if \(!epicRefresh\.recheckAlertsForEdit\(\{ keys, field \}\)\.handled\) rearmCatchUpAlerts\(\);\s*\};/,
        'an edit with no succeeded key does nothing; a Planning edit only records the dirty marker (status) or nothing (priority) and never bumps the fetch-driving nonce; Catch Up status and priority edits take the scoped re-check; every other case invalidates the department request-free'
    );
    // A Catch Up/Planning priority edit patches a readiness-only epic in the held Stories Required snapshot locally (no request, no reload).
    assert.equal(dashboardSource.split("storyReadiness.patchEpic(issueKey, 'priority', priorityPatch);").length - 1, 1);
    assert.ok(dashboardSource.indexOf("applyLocalEngIssueField(issueKey, 'priority', priorityPatch, meta);") < dashboardSource.indexOf("storyReadiness.patchEpic(issueKey, 'priority', priorityPatch);"));
    // A status edit patches a readiness-only epic the same way, so removing the Planning rearm reload loses nothing.
    assert.equal(dashboardSource.split("storyReadiness.patchEpic(issueKey, 'status', { name: statusName });").length - 1, 1);
    assert.equal((dashboardSource.match(/notifyAlertCohortSettle\(\{ aborted: false \}\)/g) || []).length, 1, 'the cohort settle handler notifies waiting re-checks');
    assert.equal((dashboardSource.match(/notifyAlertCohortSettle\(\{ aborted: true \}\)/g) || []).length, 1, 'the cohort effect cleanup notifies after the cohort ref is cleared');
    assert.match(
        alertLoadEffect,
        /alertCohortRef\.current = null; notifyAlertCohortSettle\(\{ aborted: true \}\); if \(catchUpAlertVersionRef\.current === alertCohortVersion\)/,
        'the cleanup clears the cohort ref, notifies, and only then re-arms the load signature'
    );
    assert.doesNotMatch(
        dashboardSource,
        /if \(isCatchUpMode\)[^\n]*(?:catchUpAlert(?:Load|ForceRefresh|Version)Ref|rearmCatchUpAlerts)/,
        'Refresh and mutation paths must invalidate alerts even outside Catch Up'
    );
    assert.match(
        sprintDataSource,
        /if \(options\.shouldApplyResult\?\.\(\) === false\) return IGNORED_RESULT;[\s\S]*if \(!options\.automatic && options\.updateEpics !== false\)/
    );
    assert.match(sprintDataSource, /const loadAlertEpics = async \(\{ forceRefresh = false, shouldApplyResult, signal, automatic = false \} = \{\}\)/);
    assert.match(sprintDataSource, /purpose: 'alerts',[\s\S]*shouldApplyResult/);
    assert.match(sprintDataSource, /const loadReadyToCloseProductTasks = async \(\{ forceRefresh = false, shouldApplyResult, signal, automatic = false \} = \{\}\)/);
    assert.match(sprintDataSource, /const loadReadyToCloseTechTasks = async \(\{ forceRefresh = false, shouldApplyResult, signal, automatic = false \} = \{\}\)/);
    assert.match(sprintDataSource, /background: automatic/);
    assert.match(sprintDataSource, /AbortSignal\.any\(\[controller\.signal, options\.signal\]\)/);
    assert.match(sprintDataSource, /requestBacklogEpics\(backendUrl, \{ project, teamIds: activeGroupTeamIds, signal \}\)/);
    assert.match(dashboardSource, /const fetchMissingPlanningInfo = async \(sprintId, \{ shouldApplyResult, signal \} = \{\}\)/);
    assert.match(dashboardSource, /requestSignal = signal \? AbortSignal\.any\(\[controller\.signal, signal\]\) : controller\.signal/);
    assert.match(dashboardSource, /requestMissingPlanningInfo\([\s\S]*signal: requestSignal/);
    const readyToCloseLoaders = sprintDataSource.slice(
        sprintDataSource.indexOf('const loadReadyToCloseProductTasks'),
        sprintDataSource.indexOf('return {', sprintDataSource.indexOf('const loadReadyToCloseTechTasks'))
    );
    assert.equal(
        (readyToCloseLoaders.match(/if \(shouldApplyResult\?\.\(\) === false\) return;/g) || []).length,
        2,
        'Both ready-to-close loaders must reject stale task results before committing them'
    );
    assert.equal(
        (readyToCloseLoaders.match(/finally \{\s*issueEditState\?\.finishRead\(readToken\);\s*\}/g) || []).length,
        2,
        'Ready-to-close readers must release tokens after their final commit or stale-scope return'
    );
});

test('primary ENG loads reject stale group scope completions', () => {
    const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
    const sprintDataSource = fs.readFileSync(engSprintDataPath, 'utf8');

    assert.match(dashboardSource, /const groupLoadVersionRef = useRef\(0\);/);
    assert.match(
        dashboardSource,
        /const groupLoadVersion = \+\+groupLoadVersionRef\.current;[\s\S]*const shouldApplyGroupLoadResult = \(\) => groupLoadVersionRef\.current === groupLoadVersion;[\s\S]*loadMeasuredGroupTasks\(\{ shouldApplyResult: shouldApplyGroupLoadResult \}\);/
    );
    assert.match(dashboardSource, /groupLoadVersionRef\.current \+= 1;[\s\S]*abortSprintFetches\(\);/);
    assert.match(sprintDataSource, /const loadProductTasks = async \(\{ forceRefresh = false, shouldApplyResult, measurement, operatorRefresh \} = \{\}\)/);
    assert.match(sprintDataSource, /const loadTechTasks = async \(\{ forceRefresh = false, shouldApplyResult, measurement, operatorRefresh \} = \{\}\)/);
    assert.match(sprintDataSource, /fetchTasks\('product', \{ forceRefresh, shouldApplyResult, measurement, operatorRefresh \}\)/);
    assert.match(sprintDataSource, /fetchTasks\('tech', \{ forceRefresh, shouldApplyResult, measurement, operatorRefresh \}\)/);
    assert.match(
        sprintDataSource,
        /catch \(err\) \{[\s\S]*if \(options\.shouldApplyResult\?\.\(\) === false\) return IGNORED_RESULT;[\s\S]*finally \{[\s\S]*if \(useLoading && options\.shouldApplyResult\?\.\(\) !== false\)/
    );
    assert.equal(
        (sprintDataSource.match(/issueEditState\?\.finishRead\(retainedReadToken\);/g) || []).length,
        2,
        'Primary readers must stay active until each caller finishes its final task commit'
    );
});

test('deferred alert execution plan contains no agent or tool-branded worker boilerplate', () => {
    const source = fs.readFileSync(planPath, 'utf8');
    assert.doesNotMatch(source, /agentic workers|superpowers:/i);
});

test('ready-to-close alert treats only done killed and incomplete stories as closed', () => {
    const source = readOwnerSource(['frontend/src/dashboard.jsx', 'frontend/src/eng/useEngAlerts.js'], { anchor: 'export function useEngAlerts' });

    assert.match(
        source,
        /const readyToCloseStoryStatuses = new Set\(\['done', 'killed', 'incomplete'\]\);/
    );
});

test('backlog alert header chip links to the backlog epic key list in Jira', () => {
    assert.equal(fs.existsSync(engAlertsPanelPath), true, 'Expected ENG alerts panel module');
    const source = fs.readFileSync(engAlertsPanelPath, 'utf8');

    assert.match(
        source,
        /className="alert-chip"\s+href=\{buildKeyListLink\(backlogEpics\.map\(e => e\.key\)\)\}/
    );
});

test('Story readiness alerts use the authoritative composite Team requirements', () => {
    const source = readOwnerSource(['frontend/src/dashboard.jsx', 'frontend/src/eng/useEngAlerts.js'], { anchor: 'export function useEngAlerts' });
    const hierarchySource = fs.readFileSync(engWorkHierarchyPath, 'utf8');

    assert.match(
        source,
        /import \{ epicHasExplicitlyEmptySprintValue, issueMatchesSelectedSprint \}/
    );
    assert.match(source, /import \{ epicHasSelectedSprintLabel, epicMatchesSelectedSprint, filterExplicitBacklogEpics \}/);
    assert.match(
        source,
        /const getFuturePlanningTeamInfos = React\.useCallback/
    );
    assert.match(source, /buildStoryReadinessAlertModel\(\{/);
    assert.match(hierarchySource, /alertTargets\.filter/);
    assert.match(
        source,
        /const needsStoriesTeams = groupAlertsByTeam\(visibleAlertCollections\.needsStoriesEntries, \(entry\) => entry\.team,/
    );
    assert.match(
        source,
        /const epicHasPlanningSprintLabel = React\.useCallback\([\s\S]*epicHasSelectedSprintLabel\(epic, selectedSprintInfo\?\.name \|\| ''\)/
    );
    assert.match(source, /dismissedStoryRequirementIds/);
    assert.match(hierarchySource, /missingLabelEpicKeys\.has\(epicKey\)/);
});

test('dashboard defines a persisted global alerts panel toggle', () => {
    const source = fs.readFileSync(dashboardPath, 'utf8');
    assert.equal(fs.existsSync(engAlertsPanelPath), true, 'Expected ENG alerts panel module');
    const alertsSource = fs.readFileSync(engAlertsPanelPath, 'utf8');

    assert.match(
        source,
        /const \[showAlertsPanel, setShowAlertsPanel\] = useState\(savedPrefsRef\.current\.showAlertsPanel \?\? true\);/
    );
    assert.match(
        source,
        /showAlertsPanel: savedPrefsRef\.current\.showAlertsPanel \?\? true/
    );
    assert.match(
        source,
        /setShowAlertsPanel\(nextState\.showAlertsPanel \?\? true\);/
    );
    assert.match(
        source,
        /import EngAlertsPanel from '\.\/eng\/EngAlertsPanel\.jsx';/
    );
    assert.match(
        alertsSource,
        /className="alerts-panel-toggle"/
    );
    assert.match(
        alertsSource,
        /showAlertsPanel \? 'Hide Alerts' : 'Show Alerts'/
    );
    assert.match(
        alertsSource,
        /\{showAlertsPanel && \(\s*<div className=\{`alert-panels/
    );
    assert.match(
        source,
        /alertCounts=\{alertCounts\}/
    );
    assert.match(
        alertsSource,
        /alertCounts = \{\}/
    );
    assert.match(
        alertsSource,
        /const alertSummaryItems = summaryConfig/
    );
    assert.match(
        alertsSource,
        /className="alerts-panel-summary"/
    );
    assert.match(
        alertsSource,
        /className=\{`alerts-panel-summary-pill/
    );
    assert.match(
        alertsSource,
        /<button[\s\S]{0,320}className=\{`alerts-panel-summary-pill/
    );
    assert.match(
        alertsSource,
        /onClick=\{\(\) => handleAlertSummaryClick\(item\)\}/
    );
    assert.match(
        alertsSource,
        /document\.getElementById\(sectionId\)/
    );
    [
        'eng-alert-missing',
        'eng-alert-blocked',
        'eng-alert-followup',
        'eng-alert-backlog',
        'eng-alert-missing-team',
        'eng-alert-missing-labels',
        'eng-alert-needs-stories',
        'eng-alert-waiting',
        'eng-alert-empty',
        'eng-alert-done',
    ].forEach(sectionId => {
        assert.ok(alertsSource.includes(`id="${sectionId}" tabIndex={-1}`), `Expected focusable alert section ${sectionId}`);
    });
    assert.doesNotMatch(
        alertsSource,
        /alerts-panel-summary[\s\S]{0,400}<a/
    );
});

test('ENG alerts toolbar summary lists every alert category in panel order', () => {
    const alertsSource = fs.readFileSync(engAlertsPanelPath, 'utf8');
    const expectedOrder = [
        'missing',
        'blocked',
        'followup',
        'backlog',
        'missingTeam',
        'missingLabels',
        'needsStories',
        'waiting',
        'empty',
        'done',
    ];
    const indexes = expectedOrder.map(key => {
        const index = alertsSource.indexOf(`key: '${key}'`);
        assert.notEqual(index, -1, `Expected alert summary config to include ${key}`);
        return index;
    });
    indexes.forEach((index, position) => {
        if (position === 0) return;
        assert.ok(index > indexes[position - 1], `Expected ${expectedOrder[position]} after ${expectedOrder[position - 1]}`);
    });
    [
        'Missing info',
        'Blocked',
        'Postponed',
        'Backlog',
        'Missing team',
        'Missing labels',
        'Waiting',
        'Ready to close',
    ].forEach(label => {
        assert.ok(alertsSource.includes(`label: '${label}'`), `Expected alert summary label ${label}`);
    });
    // The two entity-named categories are built from the configured names; a count of 1 reads in the singular.
    assert.ok(alertsSource.includes("label: `${names.childPlural} required`, one: `${names.child} required`"), 'Expected the named required label');
    assert.ok(alertsSource.includes("label: `Empty ${lowerEntityWord(names.parent)}`"), 'Expected the named empty label');
});

test('ENG alerts toolbar summary CSS is responsive and uses clickable chip styles', () => {
    const css = readCssWithImports('eng.css');
    [
        '.alerts-panel-summary',
        '.alerts-panel-summary-pill',
        '.alerts-panel-summary-pill.total',
        '.alerts-panel-summary-pill.missing',
        '.alerts-panel-summary-pill.blocked',
        '.alerts-panel-summary-pill.following',
        '.alerts-panel-summary-pill.empty',
        '.alerts-panel-summary-pill.done',
    ].forEach(selector => {
        assert.ok(css.includes(selector), `Expected ${selector} in ENG CSS`);
    });
    assert.match(
        css,
        /@media \(max-width: 760px\)[\s\S]*\.alerts-panel-toolbar[\s\S]*flex-direction: column;/
    );
    assert.match(
        css,
        /\.alerts-panel-toolbar\s*\{[\s\S]*justify-content: flex-start;[\s\S]*flex-wrap: wrap;/
    );
    assert.match(
        css,
        /\.alerts-panel-toggle\s*\{[\s\S]*border-radius: 10px;/
    );
    assert.match(
        css,
        /\.alerts-panel-summary-pill\s*\{[\s\S]*min-height: 34px;[\s\S]*padding: 0\.45rem 0\.75rem;[\s\S]*border-radius: 10px;[\s\S]*font-size: 0\.72rem;[\s\S]*cursor: default;/
    );
    assert.match(
        css,
        /\.alerts-panel-summary-pill\.total\s*\{[\s\S]*background: #f4f2ec;[\s\S]*border-color: #d8d2c5;[\s\S]*color: var\(--text-primary\);/
    );
    assert.match(
        css,
        /button\.alerts-panel-summary-pill\s*\{[\s\S]*cursor: pointer;/
    );
    assert.match(
        css,
        /button\.alerts-panel-summary-pill\.blocked:hover:where\(:not\(:disabled\)\):where\(:not\(\[aria-disabled="true"\]\)\)\s*\{[\s\S]*background: rgba\(212, 56, 13, 0\.14\);/
    );
    assert.match(
        css,
        /\.alert-card\[id\^="eng-alert-"\]\s*\{[\s\S]*scroll-margin-top:/
    );
});

test('dashboard delegates ENG data loading and view rendering to ENG modules', () => {
    const source = fs.readFileSync(dashboardPath, 'utf8');
    const engViewSource = fs.readFileSync(engViewPath, 'utf8') + fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'eng', 'EngFilterControls.jsx'), 'utf8');
    const engAlertsSource = fs.readFileSync(engAlertsPanelPath, 'utf8');
    const engTaskUtilsSource = fs.readFileSync(engTaskUtilsPath, 'utf8');

    assert.equal(fs.existsSync(engViewPath), true, 'Expected ENG view module');
    assert.equal(fs.existsSync(engSprintDataPath), true, 'Expected ENG sprint data hook module');
    assert.equal(fs.existsSync(engTaskUtilsPath), true, 'Expected ENG task utility module');
    assert.equal(fs.existsSync(engAlertsPanelPath), true, 'Expected ENG alerts panel module');

    assert.match(source, /import EngView from '\.\/eng\/EngView\.jsx';/);
    assert.match(source, /import \{ ENG_TASK_LOAD_OUTCOME, useEngSprintData \} from '\.\/eng\/useEngSprintData\.js';/);
    assert.match(source, /import \{[\s\S]*getTaskTeamInfo[\s\S]*resetEngFilters[\s\S]*\} from '\.\/eng\/engTaskUtils\.js';/);
    assert.match(source, /<EngView[\s>]/);
    assert.match(source, /<EngAlertsPanel[\s>]/);
    assert.match(source, /useEngSprintData\(/);
    assert.doesNotMatch(source, /className=\{`alert-card /);
    assert.doesNotMatch(source, /className="filters-strip"/);
    assert.doesNotMatch(source, /className=\{`task-list /);
    assert.match(engAlertsSource, /className=\{`alert-card missing/);
    assert.match(engAlertsSource, /className=\{`alert-card blocked/);
    assert.match(engAlertsSource, /className=\{`alert-card done-epic/);
    assert.match(engViewSource, /<EngFilterBar[\s>]/);
    assert.match(engViewSource, /className=\{`task-list /);
    assert.match(engViewSource, /<EmptyState title="No tasks found" className="eng-empty-results">/);
    assert.match(source, /const clearEngFilters = React\.useCallback\(\(\) => resetEngFilters\(/);
    assert.match(engTaskUtilsSource, /export function resetEngFilters\(/);
    assert.match(engTaskUtilsSource, /setSearchInput\(''\);[\s\S]*setSearchQuery\(''\);[\s\S]*setSelectedTeams\(\['all'\]\);/);
    assert.match(engTaskUtilsSource, /trackFilterChanged\('clear_all'/);
    assert.match(engViewSource, /Clear all filters/);
    assert.match(engViewSource, /onChange=\{onFacetChange\}/);
    assert.doesNotMatch(source, /fetchEngTasks,\s*$/m);
    assert.doesNotMatch(source, /fetchBacklogEpics as requestBacklogEpics/);
});

test('ENG sprint data hook preserves startup request sequencing markers', () => {
    assert.equal(fs.existsSync(engSprintDataPath), true, 'Expected ENG sprint data hook module');
    const source = fs.readFileSync(engSprintDataPath, 'utf8');

    const loadProductIndex = source.indexOf('const loadProductTasks');
    const readyToCloseIndex = source.indexOf("purpose: 'ready-to-close'");
    assert.notEqual(loadProductIndex, -1, 'Expected visible product task loader in ENG data hook');
    assert.notEqual(readyToCloseIndex, -1, 'Expected deferred ready-to-close loader in ENG data hook');
    assert.ok(loadProductIndex < readyToCloseIndex, 'Expected visible sprint task loaders before ready-to-close alert loaders');

    assert.match(source, /const data = await fetchTasks\('product', \{ forceRefresh, shouldApplyResult, measurement, operatorRefresh \}\);/);
    assert.match(source, /const data = await fetchTasks\('tech', \{ forceRefresh, shouldApplyResult, measurement, operatorRefresh \}\);/);
    assert.match(source, /sprintOverride: '',\s*purpose: 'ready-to-close'/);
    assert.match(source, /fetchBacklogEpics = async \(project, \{ signal \} = \{\}\) =>/);
    assert.match(source, /activeGroupId && activeGroupTeamIds\.length === 0/);
});

test('dashboard task display uses shared issue view helpers', () => {
    const source = fs.readFileSync(dashboardPath, 'utf8');
    const epicBlockSource = readOwnerSource(['frontend/src/eng/EpicBlock.jsx'], { anchor: 'export function EpicBlock(' });
    const issueCardSource = fs.existsSync(issueCardPath) ? fs.readFileSync(issueCardPath, 'utf8') : '';
    const helperSource = fs.existsSync(issueViewUtilsPath) ? fs.readFileSync(issueViewUtilsPath, 'utf8') : '';

    assert.equal(fs.existsSync(issueCardPath), true, 'Expected shared IssueCard component module');
    assert.equal(fs.existsSync(issueViewUtilsPath), true, 'Expected shared issueViewUtils helper module');
    assert.match(source, /import \{ IssueCardContext \} from '\.\/issues\/IssueCard\.jsx';/);
    assert.match(epicBlockSource, /import IssueCard from '\.\.\/issues\/IssueCard\.jsx';/);
    assert.match(epicBlockSource, /<IssueCard/);
    assert.match(source, /import \{\s*formatPriorityShort,\s*getIssueStatusClassName\s*\} from '\.\/issues\/issueViewUtils\.js';/);
    assert.match(epicBlockSource, /import \{\s*getIssueStatusClassName,\s*getIssueTeamLabel\s*\} from '\.\.\/issues\/issueViewUtils\.js';/);
    assert.match(source, /formatPriorityShort\(priority\)/);
    assert.match(issueCardSource, /import StatusPill from '\.\.\/ui\/StatusPill\.jsx';/);
    assert.match(issueCardSource, /<StatusPill/);
    assert.match(epicBlockSource, /getIssueStatusClassName\(task\.fields\.status\?\.name\)/);
    assert.match(epicBlockSource, /getIssueTeamLabel\(teamInfo\)/);
    assert.match(helperSource, /export function formatPriorityShort/);
    assert.match(helperSource, /export function getIssueStatusClassName/);
    assert.match(helperSource, /export function getIssueTeamLabel/);
});

test('issue view helpers preserve status, priority, and team display behavior', () => {
    const {
        normalizeIssueStatus,
        getIssueStatusClassName,
        getIssueTeamLabel,
        formatPriorityShort,
    } = loadIssueViewUtils();

    assert.equal(normalizeIssueStatus(' In   Progress '), 'in progress');
    assert.equal(getIssueStatusClassName('In Progress'), 'task-status in-progress');
    assert.equal(getIssueStatusClassName('To Do', 'mapping-preview-dimmable accepted'), 'task-status mapping-preview-dimmable accepted waiting');
    assert.equal(getIssueStatusClassName('Pending'), 'task-status waiting');
    assert.equal(getIssueStatusClassName('Awaiting Validation'), 'task-status waiting');
    assert.equal(getIssueStatusClassName('Accepted'), 'task-status accepted');
    assert.equal(getIssueStatusClassName('Killed'), 'task-status killed');
    assert.equal(getIssueStatusClassName('Incomplete'), 'task-status incomplete');
    assert.equal(getIssueStatusClassName('Analysis'), 'task-status in-progress');
    assert.equal(getIssueStatusClassName('Work In Progress'), 'task-status in-progress');
    assert.equal(getIssueStatusClassName(''), 'task-status');

    assert.equal(getIssueTeamLabel({ name: 'Platform' }), 'Platform');
    assert.equal(getIssueTeamLabel({ displayName: 'Data Team' }), 'Data Team');
    assert.equal(getIssueTeamLabel({ id: 'team-1' }), 'team-1');
    assert.equal(getIssueTeamLabel('Ops'), 'Ops');
    assert.equal(getIssueTeamLabel({}), 'Unknown Team');

    assert.equal(formatPriorityShort('Blocker'), 'BLKR');
    assert.equal(formatPriorityShort('Critical'), 'CRIT');
    assert.equal(formatPriorityShort('Highest'), 'HIGH');
    assert.equal(formatPriorityShort('High'), 'HIGH');
    assert.equal(formatPriorityShort('Major'), 'MAJR');
    assert.equal(formatPriorityShort('Medium'), 'MED');
    assert.equal(formatPriorityShort('Minor'), 'MIN');
    assert.equal(formatPriorityShort('Lowest'), 'LOW');
    assert.equal(formatPriorityShort('Low'), 'LOW');
    assert.equal(formatPriorityShort(''), 'NONE');
    assert.equal(formatPriorityShort('Custom'), 'CUST');
});

test('issue status CSS keeps waiting statuses gray, progress statuses blue, and closed subtask statuses green', () => {
    const engCss = readCssWithImports('eng/epics.css');
    const epmCss = readCssWithImports('epm.css');
    const taskStatusRules = engCss.slice(
        engCss.indexOf('.task-status.done'),
        engCss.indexOf('.epic-status-pill.task-status')
    );
    const waitingRule = taskStatusRules.slice(
        taskStatusRules.indexOf('.task-status.waiting,'),
        taskStatusRules.indexOf('.task-status.postponed')
    );

    assert.ok(taskStatusRules.includes('.task-status.in-progress'));
    assert.ok(taskStatusRules.includes('.task-status.accepted'));
    assert.ok(taskStatusRules.includes('.task-status.done'));
    assert.ok(taskStatusRules.includes('.task-status.killed'));
    assert.ok(taskStatusRules.includes('.task-status.incomplete'));
    assert.match(taskStatusRules, /\.task-status\.done,[\s\S]*\.task-status\.killed,[\s\S]*\.task-status\.incomplete[\s\S]*background: #52c41a;/);
    assert.ok(taskStatusRules.includes('background: #69c0ff;'));
    assert.ok(waitingRule.includes('.task-status.to-do,'));
    assert.equal(waitingRule.includes('.task-status.accepted'), false);
    assert.ok(waitingRule.includes('.task-status.awaiting-validation,'));
    assert.ok(waitingRule.includes('.task-status.pending'));
    assert.ok(waitingRule.includes('background: #8c8c8c;'));
    assert.equal(taskStatusRules.includes('background: #597ef7;'), false);
    assert.equal(epmCss.includes('epm-project-board-status-pill'), false, 'EPM project status must use the shared .task-status palette, not a bespoke class');
});

test('dashboard late writers use issue edit generations in addition to scope guards', () => {
    const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
    assert.match(dashboardSource, /issueEditStateRef = useRef\(createEngIssueEditState\(\)\)/);
    assert.match(dashboardSource, /issueEditState: issueEditStateRef\.current/);
    assert.match(dashboardSource, /fetchMissingPlanningInfo[\s\S]*beginRead\(\)[\s\S]*reconcileIssues[\s\S]*finishRead/);
    assert.match(dashboardSource, /fetchDependencies[\s\S]*beginRead\(\{ aggregate: true \}\)[\s\S]*isCurrentAggregateRead/);
    assert.match(dashboardSource, /loadBacklog[\s\S]*beginRead\(\)[\s\S]*reconcileIssues[\s\S]*finishRead/);
    const statsDataSource = readOwnerSource(['frontend/src/stats/useStatsData.js'], { anchor: 'useStatsDerivedA' });
    assert.match(statsDataSource, /fetchBurnout[\s\S]*beginRead\(\{ aggregate: true \}\)[\s\S]*isCurrentAggregateRead/);
    assert.match(statsDataSource, /fetchCohort[\s\S]*beginRead\(\{ aggregate: true \}\)[\s\S]*isCurrentAggregateRead/);
    assert.match(statsDataSource, /loadExcludedCapacity[\s\S]*beginRead\(\{ aggregate: true \}\)[\s\S]*isCurrentAggregateRead/);
    assert.match(dashboardSource, /groupStateRef\.current\.set\(activeGroupId, stripPendingOverlays\(issueEditStateRef\.current\.reconcileSnapshot\(groupStateSnapshot\), issueEditStateRef\.current\.planningEntries\(\)\)\)/);
    assert.match(dashboardSource, /applyGroupState\(overlaySnapshot\(issueEditStateRef\.current\.reconcileSnapshot\(cached\), issueEditStateRef\.current\.planningEntries\(\)\)\)/);
    assert.doesNotMatch(dashboardSource, /projectTrackPhaseCacheRef\.current = \{\};/);
});

test('story point reconciliation rearms visible dependency and alert reads without task reload', () => {
    const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
    const dependencyEffect = dashboardSource.slice(
        dashboardSource.indexOf('const dependencyTasks = React.useMemo'),
        dashboardSource.indexOf('const issueByKey = React.useMemo')
    );
    const localPatch = dashboardSource.slice(
        dashboardSource.indexOf('const invalidateEngIssueFieldSources'),
        dashboardSource.indexOf('const statusTransitions = useEngStatusTransitions')
    );

    assert.match(dashboardSource, /isCurrentAggregateRead\(readToken\)\) \{ setDependencyRefreshNonce\(value => value \+ 1\); return ENG_TASK_LOAD_OUTCOME\.IGNORED; \}/);
    assert.match(dependencyEffect, /dependencyRefreshNonce/);
    assert.match(localPatch, /setDependencyData\(\{\}\); setDependencyLookupCache\(\{\}\); setDependencyRefreshNonce\(value => value \+ 1\)/);
    assert.match(localPatch, /rearmCatchUpAlerts\(\)/);
    assert.match(localPatch, /setInvalidationHandler\(invalidateEngIssueFieldSources\)/);
    assert.doesNotMatch(localPatch, /loadMeasuredGroupTasks/);
});

test('oversized alert scope is reported per project and kept out of generic task errors', () => {
    const sprintDataSource = fs.readFileSync(engSprintDataPath, 'utf8');
    assert.match(sprintDataSource, /ALERT_SCOPE_TOO_LARGE: 'alert_scope_too_large'/);
    assert.match(
        sprintDataSource,
        /if \(options\.shouldApplyResult\?\.\(\) === false\) return IGNORED_RESULT;\s*if \(options\.purpose === 'alerts' && err\.code === 'alert_scope_too_large'\) return ALERT_SCOPE_TOO_LARGE_RESULT;/
    );
    const loadAlertEpics = sprintDataSource.slice(
        sprintDataSource.indexOf('const loadAlertEpics = async'),
        sprintDataSource.indexOf('const loadReadyToCloseProductTasks')
    );
    assert.equal((loadAlertEpics.match(/setErrorOnFailure: false/g) || []).length, 2);
    assert.match(loadAlertEpics, /return \{ product: toAlertOutcome\(results\[0\]\), tech: toAlertOutcome\(results\[1\]\) \};/);
});

test('oversized alert scope gates alert-purpose epicsInScope once and stays scope-guarded', () => {
    const dashboardSource = readOwnerSource(['frontend/src/dashboard.jsx', 'frontend/src/eng/useEngAlerts.js'], { anchor: 'export function useEngAlerts' });
    const alertLoadEffectStart = dashboardSource.indexOf('const alertLoadSignature =');
    const alertLoadEffect = dashboardSource.slice(alertLoadEffectStart, dashboardSource.indexOf('}, [', alertLoadEffectStart));
    assert.match(
        alertLoadEffect,
        /\.then\(\(alertOutcomes\) => \{\s*if \(!shouldApplyAlertResult\(\)\) return;[\s\S]*ENG_TASK_LOAD_OUTCOME\.ALERT_SCOPE_TOO_LARGE[\s\S]*setAlertScopeTooLargeKey\(alertLoadSignature\)[\s\S]*ENG_TASK_LOAD_OUTCOME\.APPLIED[\s\S]*setAlertScopeTooLargeKey\(''\)/
    );
    assert.match(dashboardSource, /const alertScopeTooLarge = Boolean\(alertScopeTooLargeKey\) && alertScopeTooLargeKey === catchUpAlertScopeKey;/);
    assert.match(dashboardSource, /const alertEpicsInScope = React\.useMemo\(\s*\(\) => \(alertScopeTooLarge \? \[\] : epicsInScope\),\s*\[alertScopeTooLarge, epicsInScope\]\s*\);/);

    const alertDerivation = dashboardSource.slice(
        dashboardSource.indexOf('const alertEpicsInScope = React.useMemo('),
        dashboardSource.indexOf('const sortByPriorityThenSummary')
    );
    assert.match(alertDerivation, /const planningCandidateEpics = React\.useMemo\(\(\) => \{\s*return alertEpicsInScope\.filter/);
    assert.match(alertDerivation, /const emptyEpics = alertEpicsInScope\s*\.filter/);
    assert.match(alertDerivation, /\[\.\.\.readyToCloseEpicsInScope, \.\.\.alertEpicsInScope\]/);
    assert.doesNotMatch(alertDerivation.slice(alertDerivation.indexOf(');') + 2), /\bepicsInScope\b/);
    assert.match(dashboardSource, /<EngAlertsPanel[\s\S]*alertScopeTooLarge=\{alertScopeTooLarge\}/);
});

test('oversized alert notice reuses the Story readiness notice without actions', () => {
    const panelSource = fs.readFileSync(engAlertsPanelPath, 'utf8');
    const noticeStart = panelSource.indexOf('const alertScopeNotice');
    assert.notEqual(noticeStart, -1);
    const notice = panelSource.slice(noticeStart, panelSource.indexOf(': null;', noticeStart));
    assert.match(notice, /<div className="story-readiness-notice" role="status">/);
    assert.ok(notice.includes("This Department is too large for {names.parent} alerts: more than 2,000 open {names.parentPlural} match its Teams and labels in Product or Tech. {names.parent} alerts are hidden; {names.child} alerts are still shown. Narrow the Department's Teams or labels."));
    assert.doesNotMatch(notice, /<button|onClick|Settings/);
    assert.match(panelSource, /if \(selectedView !== 'eng' \|\| \(alertItemCount <= 0 && !alertScopeTooLarge\)\) \{/);
});
