const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const { readDashboardCssSource } = require('./css_source_helpers');
const { readOwnerSource } = require('./frontend_source_helpers');
const epmSettingsTabSource = readOwnerSource(['frontend/src/epm/EpmSettingsTab.jsx'], { anchor: 'export default function EpmSettingsTab(' });

const dashboardPath = path.join(__dirname, '..', 'frontend', 'src', 'dashboard.jsx');
const epmApiPath = path.join(__dirname, '..', 'frontend', 'src', 'api', 'epmApi.js');
const epmViewDataPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'useEpmViewData.js');
const epmControlsPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmControls.jsx');
const epmViewPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmView.jsx');
const epmSettingsPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmSettings.jsx');
const epmRollupPanelPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmRollupPanel.jsx');
const epmRollupTreePath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmRollupTree.jsx');
const epmProjectCollapseAllButtonPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmProjectCollapseAllButton.jsx');
const engViewPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'EngView.jsx');
const engModeControlPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'EngModeControl.jsx');
const issueCardPath = path.join(__dirname, '..', 'frontend', 'src', 'issues', 'IssueCard.jsx');
const issueDependenciesPath = path.join(__dirname, '..', 'frontend', 'src', 'issues', 'IssueDependencies.jsx');
const engSprintDataPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'useEngSprintData.js');
const helperPath = path.join(__dirname, '..', 'frontend', 'src', 'epm', 'epmProjectUtils.mjs');
const segmentedControlPath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'SegmentedControl.jsx');
const controlFieldPath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'ControlField.jsx');
const iconButtonPath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'IconButton.jsx');
const loadingRowsPath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'LoadingRows.jsx');
const loadingStatePath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'LoadingState.jsx');
const emptyStatePath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'EmptyState.jsx');
const statusPillPath = path.join(__dirname, '..', 'frontend', 'src', 'ui', 'StatusPill.jsx');

const dashboardSource = fs.readFileSync(dashboardPath, 'utf8');
const segmentedControlSource = fs.existsSync(segmentedControlPath) ? fs.readFileSync(segmentedControlPath, 'utf8') : '';
const controlFieldSource = fs.existsSync(controlFieldPath) ? fs.readFileSync(controlFieldPath, 'utf8') : '';
const iconButtonSource = fs.existsSync(iconButtonPath) ? fs.readFileSync(iconButtonPath, 'utf8') : '';
const loadingRowsSource = fs.existsSync(loadingRowsPath) ? fs.readFileSync(loadingRowsPath, 'utf8') : '';
const loadingStateSource = fs.existsSync(loadingStatePath) ? fs.readFileSync(loadingStatePath, 'utf8') : '';
const emptyStateSource = fs.existsSync(emptyStatePath) ? fs.readFileSync(emptyStatePath, 'utf8') : '';
const statusPillSource = fs.existsSync(statusPillPath) ? fs.readFileSync(statusPillPath, 'utf8') : '';
const dashboardCssSource = readDashboardCssSource(path.join(__dirname, '..'));
const epmApiSource = fs.existsSync(epmApiPath) ? fs.readFileSync(epmApiPath, 'utf8') : '';
const epmViewDataSource = fs.existsSync(epmViewDataPath) ? fs.readFileSync(epmViewDataPath, 'utf8') : '';
const epmControlsSource = fs.existsSync(epmControlsPath) ? fs.readFileSync(epmControlsPath, 'utf8') : '';
const epmViewSource = fs.existsSync(epmViewPath) ? fs.readFileSync(epmViewPath, 'utf8') : '';
const epmSettingsSource = fs.existsSync(epmSettingsPath) ? fs.readFileSync(epmSettingsPath, 'utf8') : '';
const epmRollupPanelSource = fs.existsSync(epmRollupPanelPath) ? fs.readFileSync(epmRollupPanelPath, 'utf8') : '';
const epmRollupTreeSource = fs.existsSync(epmRollupTreePath) ? fs.readFileSync(epmRollupTreePath, 'utf8') : '';
const epmProjectCollapseAllButtonSource = fs.existsSync(epmProjectCollapseAllButtonPath) ? fs.readFileSync(epmProjectCollapseAllButtonPath, 'utf8') : '';
const engViewSource = fs.existsSync(engViewPath) ? fs.readFileSync(engViewPath, 'utf8') : '';
const engModeControlSource = fs.existsSync(engModeControlPath) ? fs.readFileSync(engModeControlPath, 'utf8') : '';
const issueCardSource = fs.existsSync(issueCardPath) ? fs.readFileSync(issueCardPath, 'utf8') : '';
const issueDependenciesSource = fs.existsSync(issueDependenciesPath) ? fs.readFileSync(issueDependenciesPath, 'utf8') : '';
const engSprintDataSource = fs.existsSync(engSprintDataPath) ? fs.readFileSync(engSprintDataPath, 'utf8') : '';
const helperSource = fs.existsSync(helperPath) ? fs.readFileSync(helperPath, 'utf8') : '';

function cssRuleBodies(source, selector) {
    const bodies = [];
    const ruleStart = `${selector} {`;
    let searchFrom = 0;
    while (searchFrom < source.length) {
        const start = source.indexOf(ruleStart, searchFrom);
        if (start === -1) break;
        let boundaryIndex = start - 1;
        while (boundaryIndex >= 0 && (source[boundaryIndex] === ' ' || source[boundaryIndex] === '\t')) {
            boundaryIndex -= 1;
        }
        const previous = boundaryIndex < 0 ? '' : source[boundaryIndex];
        if (previous && previous !== '\n' && previous !== '\r' && previous !== '}') {
            searchFrom = start + selector.length;
            continue;
        }
        const openBrace = source.indexOf('{', start);
        const closeBrace = source.indexOf('}', openBrace);
        assert.notStrictEqual(closeBrace, -1, `Expected CSS selector ${selector} to have a closing brace`);
        bodies.push(source.slice(openBrace + 1, closeBrace));
        searchFrom = closeBrace + 1;
    }
    assert.ok(bodies.length > 0, `Expected CSS selector ${selector}`);
    return bodies;
}

function assertRuleIncludes(selector, declaration) {
    assert.ok(
        cssRuleBodies(dashboardCssSource, selector).some(body => body.includes(declaration)),
        `Expected ${selector} to include ${declaration}`
    );
}

function assertRuleExcludes(selector, declaration) {
    assert.equal(
        cssRuleBodies(dashboardCssSource, selector).some(body => body.includes(declaration)),
        false,
        `Expected ${selector} not to include compact declaration ${declaration}`
    );
}

function countOccurrences(source, needle) {
    return (source.match(new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
}

function hasCallAfter(source, marker, call) {
    const markerIndex = source.indexOf(marker);
    if (markerIndex === -1) return false;
    return source.indexOf(call, markerIndex) !== -1;
}

function findMatchingBrace(source, openBraceIndex) {
    let depth = 0;
    for (let index = openBraceIndex; index < source.length; index += 1) {
        const char = source[index];
        if (char === '{') {
            depth += 1;
        } else if (char === '}') {
            depth -= 1;
            if (depth === 0) {
                return index;
            }
        }
    }
    return -1;
}

function getUseEffectBodies(source) {
    const bodies = [];
    const effectPattern = /(?:React\.)?useEffect\(\(\) => \{/g;
    let match;
    while ((match = effectPattern.exec(source)) !== null) {
        const openBraceIndex = match.index + match[0].length - 1;
        const closeBraceIndex = findMatchingBrace(source, openBraceIndex);
        assert.notStrictEqual(closeBraceIndex, -1, `Expected closing brace for useEffect at ${match.index}`);
        bodies.push(source.slice(openBraceIndex + 1, closeBraceIndex));
        effectPattern.lastIndex = closeBraceIndex + 1;
    }
    return bodies;
}

function getConstFunctionBodies(source) {
    const bodies = new Map();
    const functionPattern = /const\s+([A-Za-z0-9_]+)\s*=\s*(?:React\.useCallback\(\s*)?(?:async\s*)?\([^)]*\)\s*=>\s*\{/g;
    let match;
    while ((match = functionPattern.exec(source)) !== null) {
        const openBraceIndex = match.index + match[0].length - 1;
        const closeBraceIndex = findMatchingBrace(source, openBraceIndex);
        assert.notStrictEqual(closeBraceIndex, -1, `Expected closing brace for function ${match[1]}`);
        bodies.set(match[1], source.slice(openBraceIndex + 1, closeBraceIndex));
        functionPattern.lastIndex = closeBraceIndex + 1;
    }
    return bodies;
}

function getSnippetBetween(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    assert.notStrictEqual(start, -1, `Expected start marker ${startMarker}`);
    const end = source.indexOf(endMarker, start);
    assert.notStrictEqual(end, -1, `Expected end marker ${endMarker}`);
    return source.slice(start, end);
}

function callsFunction(source, functionName) {
    return new RegExp(`\\b${functionName}\\s*\\(`).test(source);
}

function functionCallIndex(source, functionName) {
    const match = new RegExp(`\\b${functionName}\\s*\\(`).exec(source);
    return match ? match.index : -1;
}

function getEngTaskFunctionNames() {
    const functionBodies = getConstFunctionBodies(dashboardSource);
    const engMarkers = [
        '/api/tasks-with-team-name',
        '/api/backlog-epics',
        'setProductTasksLoading(true)',
        'setTechTasksLoading(true)',
        'fetchTasks(',
        'fetchBacklogEpics(',
        'loadProductTasks(',
        'loadTechTasks(',
        'loadReadyToCloseProductTasks(',
        'loadReadyToCloseTechTasks('
    ];
    const engFunctions = new Set();

    functionBodies.forEach((body, name) => {
        if (engMarkers.some(marker => body.includes(marker))) {
            engFunctions.add(name);
        }
    });

    let changed = true;
    while (changed) {
        changed = false;
        functionBodies.forEach((body, name) => {
            if (engFunctions.has(name)) return;
            if (Array.from(engFunctions).some(engFunction => callsFunction(body, engFunction))) {
                engFunctions.add(name);
                changed = true;
            }
        });
    }

    return engFunctions;
}

function firstEngTaskWorkIndex(body, engFunctions) {
    const directMarkers = [
        '/api/tasks-with-team-name',
        '/api/backlog-epics',
        'setProductTasksLoading(true)',
        'setTechTasksLoading(true)',
        'fetchTasks(',
        'fetchBacklogEpics(',
        'loadProductTasks(',
        'loadTechTasks(',
        'loadReadyToCloseProductTasks(',
        'loadReadyToCloseTechTasks('
    ];
    const indexes = directMarkers
        .map(marker => body.indexOf(marker))
        .filter(index => index !== -1);
    Array.from(engFunctions).forEach(functionName => {
        const index = functionCallIndex(body, functionName);
        if (index !== -1) {
            indexes.push(index);
        }
    });
    return indexes.length ? Math.min(...indexes) : -1;
}

function leadingEngGuardMatch(body) {
    const skippedPrefix = /^\s*(?:\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*/.exec(body)[0];
    const guardPattern = /if\s*\(\s*selectedView\s*!==\s*'eng'\s*\)\s*(?:return\s*;|\{\s*return\s*;\s*\})/;
    const match = guardPattern.exec(body.slice(skippedPrefix.length));
    if (!match || match.index !== 0) return null;
    return {
        index: skippedPrefix.length,
        end: skippedPrefix.length + match[0].length
    };
}

function assertUseEffectGuardedForEng(label, body, firstEngWorkIndex) {
    const guardMatch = leadingEngGuardMatch(body);
    assert.ok(
        guardMatch && guardMatch.index < firstEngWorkIndex,
        `Expected ${label} to start with selectedView ENG guard before ENG-only work`
    );
}

function assertAllEngTaskEffectsGuarded() {
    const engFunctions = getEngTaskFunctionNames();
    const matchingEffects = getUseEffectBodies(dashboardSource)
        .map((body, index) => ({ body, index }))
        .map(effect => ({
            ...effect,
            firstEngWorkIndex: firstEngTaskWorkIndex(effect.body, engFunctions)
        }))
        .filter(effect => effect.firstEngWorkIndex !== -1);
    assert.ok(matchingEffects.length > 0, 'Expected at least one useEffect to reach ENG task fetching work');
    matchingEffects.forEach(effect => {
        assertUseEffectGuardedForEng(`useEffect #${effect.index}`, effect.body, effect.firstEngWorkIndex);
    });
}

test('ENG compact layout CSS stays scoped away from EPM issue boards', () => {
    assert.ok(
        epmRollupPanelSource.includes('task-list epm-issue-board epm-portfolio-board'),
        'Expected EPM portfolio rollup wrapper to keep epm-issue-board'
    );
    assert.ok(
        epmRollupPanelSource.includes('task-list epm-issue-board ${'),
        'Expected EPM selected-project rollup wrapper to keep epm-issue-board'
    );

    // The Catch Up filter cards and their .filters-strip scoping are gone with the compact bar;
    // what still needs scoping away from EPM boards is the task list itself.
    [
        '.task-list:not(.epm-issue-board) > .epic-block',
        '.task-list:not(.epm-issue-board) .epic-block > .epic-header',
        '.task-list:not(.epm-issue-board) > .epic-block > .task-item',
        '.task-list:not(.epm-issue-board) > .epic-block > .task-item .task-header',
        '.task-list:not(.epm-issue-board) > .epic-block > .task-item .task-headline',
        '.task-list:not(.epm-issue-board) > .epic-block > .task-item .task-title',
        '.task-list:not(.epm-issue-board) > .epic-block > .task-item .task-meta',
        '.task-list:not(.epm-issue-board) > .epic-block > .task-item .dependency-strip'
    ].forEach(selector => {
        assert.ok(
            dashboardCssSource.includes(selector),
            `Expected compact layout selector to be scoped as ${selector}`
        );
    });

    assert.equal(
        dashboardCssSource.includes('.task-list :not(.epm-issue-board)'),
        false,
        'Do not use descendant :not() for EPM exclusion; scope :not() on the task-list itself'
    );

    assert.equal(
        dashboardCssSource.includes('.filters-strip'),
        false,
        'The filter-card strip no longer renders, so no stylesheet should still scope to it'
    );
    assert.equal(
        dashboardCssSource.includes('.stat-card.killed'),
        false,
        'Killed stat-card CSS should be removed with the Killed Show only card'
    );
    assertRuleIncludes('.task-list:not(.epm-issue-board) > .epic-block > .task-item', 'padding: 0.72rem 0.95rem;');
    assertRuleIncludes('.task-list:not(.epm-issue-board) > .epic-block > .task-item', 'margin-bottom: 0.55rem;');
    assertRuleIncludes('.task-list:not(.epm-issue-board) > .epic-block > .task-item .task-title', 'font-size: 0.98rem;');

    assertRuleExcludes('.task-item', 'padding: 0.72rem 0.95rem;');
    assertRuleExcludes('.task-item', 'margin-bottom: 0.55rem;');
    assertRuleExcludes('.task-title', 'font-size: 0.98rem;');
    assertRuleExcludes('.epic-block', 'padding: 0.55rem;');
    assertRuleExcludes('.epic-block', 'margin-bottom: 0.8rem;');
    assertRuleExcludes('.epic-header', 'padding: 0.32rem 0;');
    assertRuleExcludes('.epic-header', 'margin-bottom: 0.5rem;');
    assertRuleExcludes('.epic-header', 'gap: 0.65rem;');
});

test('dashboard source keeps the ENG and EPM switch contract', () => {
    assert.ok(dashboardSource.includes('selectedView'), 'Expected selectedView state in dashboard.jsx');
    assert.ok(dashboardSource.includes('epmTab'), 'Expected epmTab state in dashboard.jsx');
    assert.ok(dashboardSource.includes('renderEngModeControl'), 'Expected ENG mode control renderer in dashboard.jsx');
    assert.ok(engModeControlSource.includes('ariaLabel="ENG view mode"'), 'Expected ENG modes to use a segmented radiogroup');
    assert.ok(engModeControlSource.includes('className="eng-mode-control"'), 'Expected ENG modes to keep their control class');
    assert.ok(!dashboardSource.includes('mode-switch-button'), 'Expected ENG modes to avoid independent toggle buttons');
    assert.ok(!dashboardSource.includes('view-switch'), 'Did not expect view-switch in dashboard.jsx');
});

test('dashboard source renders mutually exclusive view controls and delegates EPM tab controls', () => {
    const engControlsSource = readOwnerSource(['frontend/src/eng/EngControls.jsx'], { anchor: 'export function ViewSwitch(' });
    assert.ok(fs.existsSync(epmControlsPath), 'Expected EPM controls component');
    assert.ok(engControlsSource.includes('<SegmentedControl'), 'Expected dashboard selectors to use the shared segmented primitive');
    assert.ok(engControlsSource.includes('className="view-mode-control"'), 'Expected ENG/EPM selector to keep the view-mode-control class');
    assert.ok(dashboardSource.includes("import { EpmControls } from './epm/EpmControls.jsx';"), 'Expected dashboard to import EpmControls');
    assert.ok(dashboardSource.includes('<EpmControls'), 'Expected dashboard to render EpmControls');
    assert.ok(!dashboardSource.includes('const renderEpmTabs = () =>'), 'Expected dashboard not to own EPM tabs renderer');
    assert.ok(epmControlsSource.includes('className="epm-state-control"'), 'Expected EPM project-state selector to keep the epm-state-control class');
    assert.ok(epmControlsSource.includes('ariaLabel="EPM project state"'), 'Expected EPM tabs to preserve their accessible label');
    assert.ok(segmentedControlSource.includes("['segmented-control', className]"), 'Expected SegmentedControl to preserve the segmented-control wrapper class');
    assert.ok(segmentedControlSource.includes('role="radiogroup"'), 'Expected SegmentedControl to expose radio group semantics');
    assert.ok(segmentedControlSource.includes('role="radio"'), 'Expected segmented options to expose radio semantics');
    assert.ok(segmentedControlSource.includes('aria-checked={active}'), 'Expected segmented options to expose checked state');
    const epmControlsReturn = getSnippetBetween(
        epmControlsSource,
        'return (\n        <>',
        '\n        </>\n    );'
    );
    const subGoalIndex = epmControlsReturn.indexOf('{renderEpmSubGoalPicker()}');
    const projectIndex = epmControlsReturn.indexOf('{renderEpmProjectPicker()}');
    const sortIndex = epmControlsReturn.indexOf('{renderEpmSortPicker()}');
    const collapseIndex = epmControlsReturn.indexOf('{renderEpmProjectCollapseAllButton?.(surface)}');
    const stateModeIndex = epmControlsReturn.indexOf('{showStateControl && renderEpmTabs()}');
    assert.ok(subGoalIndex !== -1 && projectIndex !== -1 && sortIndex !== -1 && collapseIndex !== -1 && stateModeIndex !== -1, 'Expected EPM sub-goal, project, sort, collapse-all, and state-mode controls');
    assert.ok(
        subGoalIndex < projectIndex && projectIndex < sortIndex && sortIndex < collapseIndex && collapseIndex < stateModeIndex,
        'Expected EPM controls order to be sub-goals, projects, sort, collapse-all, then view modes after Sprint'
    );
});

test('dashboard source uses shared basic UI primitives for representative controls and states', () => {
    const engControlsSource = readOwnerSource(['frontend/src/eng/EngControls.jsx'], { anchor: 'export function ViewSwitch(' });
    assert.ok(engControlsSource.includes('export function SearchControl('), 'Expected the ENG search control owner');
    assert.ok(fs.existsSync(epmControlsPath), 'Expected EPM controls component');
    assert.ok(fs.existsSync(epmViewPath), 'Expected EPM view component');
    assert.ok(fs.existsSync(segmentedControlPath), 'Expected shared SegmentedControl primitive');
    assert.ok(fs.existsSync(controlFieldPath), 'Expected shared ControlField primitive');
    assert.ok(fs.existsSync(iconButtonPath), 'Expected shared IconButton primitive');
    assert.ok(fs.existsSync(loadingRowsPath), 'Expected shared LoadingRows primitive');
    assert.ok(fs.existsSync(loadingStatePath), 'Expected shared LoadingState primitive');
    assert.ok(fs.existsSync(emptyStatePath), 'Expected shared EmptyState primitive');
    assert.ok(engControlsSource.includes("import SegmentedControl from '../ui/SegmentedControl.jsx';"), 'Expected ENG controls to import SegmentedControl');
    assert.ok(engControlsSource.includes("import ControlField from '../ui/ControlField.jsx';"), 'Expected ENG controls to import ControlField');
    assert.ok(dashboardSource.includes("import IconButton from './ui/IconButton.jsx';"), 'Expected dashboard to import IconButton');
    assert.ok(epmSettingsTabSource.includes("import LoadingRows from '../ui/LoadingRows.jsx';"), 'Expected the EPM tab container to import LoadingRows');
    assert.ok(epmViewSource.includes("import LoadingState from '../ui/LoadingState.jsx';"), 'Expected EPM view to import LoadingState');
    assert.ok(engViewSource.includes("import LoadingState from '../ui/LoadingState.jsx';"), 'Expected ENG view to import LoadingState');
    assert.ok(dashboardSource.includes("import EmptyState from './ui/EmptyState.jsx';"), 'Expected dashboard to import EmptyState');
    assert.ok(engControlsSource.includes('<SegmentedControl') && engControlsSource.includes('className="view-mode-control"'), 'Expected ENG/EPM selector to use SegmentedControl');
    assert.ok(engControlsSource.includes('<ControlField') && engControlsSource.includes('label="Find"'), 'Expected header search control to use ControlField');
    assert.ok(dashboardSource.includes('<IconButton') && dashboardSource.includes('className="header-icon-button refresh-icon"'), 'Expected compact refresh action to use the shared header IconButton geometry');
    assert.ok(epmSettingsTabSource.includes('<LoadingRows') && epmSettingsTabSource.includes('className="epm-project-skeleton-list"'), 'Expected EPM project loading rows to use LoadingRows');
    assert.ok(loadingStateSource.includes('epm-burst.svg'), 'Expected LoadingState to use the EPM burst asset');
    assert.ok(loadingStateSource.includes('loading-mark-spinner'), 'Expected LoadingState to expose a rotating spinner mark');
    assert.ok(epmViewSource.includes('<LoadingState') && epmViewSource.includes('title="Loading EPM settings"'), 'Expected EPM loading states to use LoadingState');
    assert.ok(epmControlsSource.includes("import SegmentedControl from '../ui/SegmentedControl.jsx';"), 'Expected EpmControls to import SegmentedControl');
    assert.ok(epmControlsSource.includes("import ControlField from '../ui/ControlField.jsx';"), 'Expected EpmControls to import ControlField');
    assert.ok(epmViewSource.includes("import EmptyState from '../ui/EmptyState.jsx';"), 'Expected EpmView to import EmptyState');
    assert.ok(controlFieldSource.includes("['control-field', className]"), 'Expected ControlField to preserve the control-field wrapper class');
    assert.ok(controlFieldSource.includes('data-label={dataLabel}'), 'Expected ControlField to preserve compact data-label behavior');
    assert.ok(controlFieldSource.includes('<span className="control-label">{label}</span>'), 'Expected ControlField to preserve visible control labels');
    assert.ok(iconButtonSource.includes("[variant, className, isLoading ? 'is-loading' : '']"), 'Expected IconButton to preserve variant/class/loading composition order');
    assert.ok(iconButtonSource.includes("if (Element === 'button')") && iconButtonSource.includes('elementProps.type = type'), 'Expected IconButton to keep button type handling off anchors');
    assert.ok(loadingRowsSource.includes('Array.from({ length: rows }') && loadingRowsSource.includes('Array.from({ length: columns }'), 'Expected LoadingRows to generate the requested row and column skeleton spans');
    assert.ok(emptyStateSource.includes("['empty-state', className]"), 'Expected EmptyState to preserve the empty-state wrapper class');
    assert.ok(emptyStateSource.includes('<h2>{title}</h2>'), 'Expected EmptyState to preserve the heading structure');
});

test('compact sticky header keeps search available for every dashboard view', () => {
    const compactHeader = getSnippetBetween(
        dashboardSource,
        'className={`compact-sticky-header ${compactStickyVisible ?',
        "{selectedView === 'eng' && !showBoard && !isCompletedSprintSelected && engWorkspaceConfigured && ("
    );
    assert.ok(compactHeader.includes('compact-sticky-header-search'), 'Expected compact header to render its search container');
    assert.ok(compactHeader.includes("{renderSearchControl('compact', 'compact-sticky-header-search-field')}"), 'Expected compact header search to use the shared search control');
    assert.ok(!compactHeader.includes("{selectedView === 'eng' && (\n                                    <div className=\"compact-sticky-header-search\">"), 'Expected compact search not to be ENG-only');
});

test('EPM rollup panel shows Jira Home project status and epic status pills', () => {
    assert.ok(epmRollupPanelSource.includes("import { getIssueStatusClassName } from '../issues/issueViewUtils.js';"), 'Expected EPM rollup to use shared issue status classes');
    assert.ok(epmRollupPanelSource.includes("getIssueStatusClassName(getEpmProjectStatusSemanticClass(projectStatus"), 'Expected EPM project board headers to render Jira Home status through the shared task-status epic-status-pill classes');
    assert.ok(!epmRollupPanelSource.includes('epm-project-board-status-pill'), 'Expected the bespoke EPM project status pill class to be removed');
    assert.ok(epmRollupPanelSource.includes('epic-status-pill'), 'Expected EPM epic headers to render epic status pills');
    assert.ok(epmRollupPanelSource.includes('label={epic.status}'), 'Expected EPM epic status label to come from Jira issue status');
});

test('EPM status and label chips use the shared StatusPill primitive', () => {
    assert.ok(fs.existsSync(statusPillPath), 'Expected shared StatusPill primitive');
    assert.ok(statusPillSource.includes("['status-pill', className]"), 'Expected StatusPill to preserve a stable base class');
    assert.ok(statusPillSource.includes('title={title}') && !statusPillSource.includes('title || label'), 'Expected StatusPill to add no tooltip that merely repeats its label');
    assert.ok(epmRollupPanelSource.includes('<span className="epic-key" title={project.label}>{project.label}</span>'), 'Expected duplicate-callout project labels to render as the shared epic-key with their full text as an explicit title');
    assert.ok(!epmRollupPanelSource.includes('epm-project-board-label-pill') && !epmRollupPanelSource.includes('epm-duplicates-project-label'), 'Expected the bespoke EPM label pill classes to be removed');
    assert.ok(epmRollupPanelSource.includes("import StatusPill from '../ui/StatusPill.jsx';"), 'Expected EpmRollupPanel to import StatusPill');
    assert.ok(epmRollupPanelSource.includes('<StatusPill') && epmRollupPanelSource.includes("getEpmProjectStatusSemanticClass(projectStatus") && epmRollupPanelSource.includes("'epic-status-pill')"), 'Expected EPM project status to render through StatusPill with shared classes');
    assert.ok(epmSettingsSource.includes("import StatusPill from '../ui/StatusPill.jsx';"), 'Expected EpmSettings to import StatusPill for settings status chips');
    assert.ok(epmSettingsSource.includes('<StatusPill') && epmSettingsSource.includes('className="epm-home-status-pill"'), 'Expected EPM settings Home statuses to render through StatusPill');
});

test('EPM project picker uses the sprint-style custom dropdown', () => {
    assert.ok(fs.existsSync(epmControlsPath), 'Expected EPM controls component');
    const pickerSource = getConstFunctionBodies(epmControlsSource).get('renderEpmProjectPicker') || '';
    assert.ok(pickerSource, 'Expected EPM project picker renderer');

    assert.ok(pickerSource.includes('className="sprint-dropdown epm-project-dropdown"'), 'Expected Project to use the same dropdown shell as Sprint');
    assert.ok(pickerSource.includes('className={`sprint-dropdown-toggle ${showEpmProjectDropdown ? \'open\' : \'\'}`}'), 'Expected Project toggle to use sprint dropdown toggle styling');
    assert.ok(pickerSource.includes('className="sprint-dropdown-panel"'), 'Expected Project menu to use sprint dropdown panel styling');
    assert.ok(pickerSource.includes('className="sprint-dropdown-search"'), 'Expected Project menu to use the sprint dropdown search styling');
    assert.ok(pickerSource.includes('className="sprint-dropdown-option"'), 'Expected Project options to use sprint dropdown option styling');
    assert.ok(!pickerSource.includes('<select'), 'Project picker must not use a native select');
});

test('dashboard source keeps the ENG/EPM switch in the main header only', () => {
    assert.ok(dashboardSource.includes('renderViewSwitch()'), 'Expected renderViewSwitch() in dashboard.jsx');
    assert.strictEqual(countOccurrences(dashboardSource, 'renderViewSwitch()'), 1, 'Expected renderViewSwitch() only in the main header');
    assert.ok(
        hasCallAfter(dashboardSource, 'header-actions-row', 'renderViewSwitch()'),
        'Expected renderViewSwitch() near the main header actions row'
    );
});

test('dashboard source omits view selector and state tabs from compact sticky controls', () => {
    const compactControlsSource = getSnippetBetween(
        dashboardSource,
        'className="compact-sticky-header-controls"',
        'className="compact-sticky-header-search"'
    );
    assert.ok(!compactControlsSource.includes('renderViewSwitch()'), 'Did not expect ENG/EPM switch in compact sticky controls');
    assert.ok(
        compactControlsSource.includes("renderEpmControls('compact', { showProjectPicker: true, showStateControl: false })"),
        'Expected compact EPM controls to keep Project selector and hide state tabs'
    );
    assert.ok(
        compactControlsSource.includes("shouldUseEpmSprint(epmTab) && renderSprintControl('compact')"),
        'Expected compact EPM Active controls to keep the sprint selector'
    );
});

test('dashboard source keeps EPM settings access in the main header only', () => {
    assert.ok(dashboardSource.includes('openEpmSettingsTab'), 'Expected openEpmSettingsTab in dashboard.jsx');
    assert.strictEqual(
        countOccurrences(dashboardSource, 'title="Open EPM settings"'),
        1,
        'Expected Open EPM settings control only in the main header'
    );
    const compactControlsSource = getSnippetBetween(
        dashboardSource,
        'className="compact-sticky-header-controls"',
        'className="compact-sticky-header-search"'
    );
    assert.ok(!compactControlsSource.includes('Open EPM settings'), 'Did not expect settings gear in compact sticky controls');
});

test('context settings actions live after refresh, outside wrapping view filters', () => {
    const actionsStart = dashboardSource.indexOf('className="header-actions-row"');
    const filtersStart = dashboardSource.indexOf('className="view-filters"', actionsStart);
    const actionsSource = dashboardSource.slice(actionsStart, filtersStart);
    const filtersEnd = dashboardSource.indexOf('</header>', filtersStart);
    const filtersSource = dashboardSource.slice(filtersStart, filtersEnd);

    assert.ok(actionsSource.indexOf('className="refresh-icon"') < actionsSource.indexOf('Manage Departments'));
    assert.ok(actionsSource.indexOf('className="refresh-icon"') < actionsSource.indexOf('Open EPM settings'));
    assert.ok(actionsSource.includes('groupsLoading'));
    assert.ok(actionsSource.includes('canEditEpmConfiguration'));
    assert.equal(filtersSource.includes('className="group-gear-button"'), false);
});

test('dashboard uses a project-stack icon for the EPM collapse-all control', () => {
    assert.ok(dashboardSource.includes('renderEpmProjectCollapseAllButton'), 'Expected shared EPM collapse-all header control');
    assert.ok(dashboardSource.includes("import EpmProjectCollapseAllButton from './epm/EpmProjectCollapseAllButton.jsx';"), 'Expected dashboard to import the collapse-all button component');
    assert.ok(epmProjectCollapseAllButtonSource.includes('className="group-gear-button epm-project-collapse-all-button"'), 'Expected compact icon-sized collapse-all button');
    assert.ok(epmProjectCollapseAllButtonSource.includes('aria-label={label}'), 'Expected collapse-all button to use the current action label');
    assert.ok(epmProjectCollapseAllButtonSource.includes('className="epm-project-collapse-all-icon"'), 'Expected a dedicated EPM collapse-all icon');
    assert.ok(epmProjectCollapseAllButtonSource.includes('className="epm-project-collapse-all-stack"'), 'Expected collapse-all icon to show project board stack');
    assert.ok(epmProjectCollapseAllButtonSource.includes('className="epm-project-collapse-all-arrows"'), 'Expected collapse-all icon to show collapse/expand direction');
    assert.ok(dashboardCssSource.includes('.epm-project-collapse-all-button .epm-project-collapse-all-icon'), 'Expected collapse-all icon sizing override');
    assert.ok(!dashboardSource.includes('<path d="M5 12h14"'), 'Did not expect the old divider-only collapse glyph');

    const epmControlsStart = dashboardSource.indexOf('<EpmControls');
    const epmControlsEnd = dashboardSource.indexOf('/>', epmControlsStart);
    assert.notStrictEqual(epmControlsStart, -1, 'Expected EpmControls in dashboard.jsx');
    assert.notStrictEqual(epmControlsEnd, -1, 'Expected EpmControls closing tag');
    const mainControlsSource = dashboardSource.slice(epmControlsStart, epmControlsEnd);
    assert.ok(mainControlsSource.includes('renderEpmProjectCollapseAllButton={renderEpmProjectCollapseAllButton}'), 'Expected main collapse-all control to be delegated into EpmControls before header buttons');

    assert.ok(epmControlsSource.includes('{renderEpmProjectCollapseAllButton?.(surface)}'), 'Expected compact collapse-all control to render through EpmControls');
    const compactControlsSource = getSnippetBetween(
        dashboardSource,
        'className="compact-sticky-header-controls"',
        'className="compact-sticky-header-search"'
    );
    assert.ok(!compactControlsSource.includes('title="Open EPM settings"'), 'Did not expect compact collapse-all control to sit beside a settings gear');
});

test('epm helper file exists without ambiguous Active-only helper copy', () => {
    assert.ok(fs.existsSync(helperPath), 'Expected frontend/src/epm/epmProjectUtils.mjs to exist');
    assert.ok(helperSource.includes('shouldUseEpmSprint'), 'Expected shouldUseEpmSprint in epmProjectUtils.mjs');
    assert.ok(helperSource.includes('buildRollupTree'), 'Expected buildRollupTree in epmProjectUtils.mjs');
    assert.ok(!helperSource.includes('getEpmSprintHelper'), 'Did not expect extra EPM sprint helper copy');
    assert.ok(!helperSource.includes('Active only'), 'Did not expect ambiguous Active only copy');
    assert.ok(!dashboardSource.includes('getEpmSprintHelper'), 'Did not expect dashboard.jsx to render ambiguous Active only copy');
    assert.ok(dashboardSource.includes('shouldUseEpmSprint'), 'Expected dashboard.jsx to reference shouldUseEpmSprint');
    assert.ok(epmViewDataSource.includes('buildRollupTree'), 'Expected useEpmViewData.js to reference buildRollupTree');
});

test('EPM module homes own rollup fetch and rendering while staying isolated from ENG concerns', () => {
    assert.ok(fs.existsSync(epmViewPath), 'Expected EPM view component');
    assert.ok(
        epmApiSource.includes('/api/epm/projects/${encodeURIComponent(projectId)}/rollup?${params.toString()}') || epmApiSource.includes('/api/epm/projects/'),
        'Expected EPM fetch URLs to live in api/epmApi.js'
    );
    assert.ok(epmRollupPanelSource.includes('This rollup is truncated; narrow the label or Jira scope.'), 'Expected rollup truncation UI in EpmRollupPanel.jsx');
    assert.ok(epmRollupPanelSource.includes('No issues match this label in the current scope.'), 'Expected empty rollup UI in EpmRollupPanel.jsx');
    assert.ok(epmRollupTreeSource.includes('EpmInitiativeNode'), 'Expected reusable initiative renderer in EpmRollupTree.jsx');
    assert.ok(epmRollupTreeSource.includes('EpmEpicNode'), 'Expected reusable epic renderer in EpmRollupTree.jsx');
    assert.ok(epmRollupTreeSource.includes('EpmRollupIssue'), 'Expected reusable issue renderer in EpmRollupTree.jsx');

    for (const source of [epmApiSource, epmViewSource, epmRollupPanelSource, epmRollupTreeSource]) {
        assert.ok(!source.includes('/api/tasks-with-team-name'), 'EPM modules must not fetch ENG tasks');
        assert.ok(!source.includes('/api/backlog-epics'), 'EPM modules must not fetch ENG backlog epics');
        assert.ok(!source.includes('showPlanning'), 'EPM modules must not own planning state');
        assert.ok(!source.includes('showScenario'), 'EPM modules must not own scenario state');
    }
});

test('EpmView renders Scenario only as an injected slot and imports no Scenario symbol', () => {
    const surfaceControlSource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'epm', 'EpmSurfaceControl.jsx'), 'utf8');
    const availabilitySource = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'epm', 'epmSurfaceAvailability.mjs'), 'utf8');
    assert.ok(epmViewSource.includes('scenarioSlot = null'), 'Expected EpmView to take the Scenario element as a slot prop');
    assert.ok(epmViewSource.includes('if (scenarioSlot) return scenarioSlot;'), 'Expected EpmView to render the slot instead of its loading, empty and rollup states');
    for (const source of [epmViewSource, surfaceControlSource, availabilitySource]) {
        assert.ok(!/from ['"][^'"]*scenario/i.test(source), 'EPM modules must not import Scenario modules');
        assert.ok(!source.includes('ScenarioView'), 'EPM modules must not name the Scenario view');
    }
    assert.ok(surfaceControlSource.includes('className="eng-mode-control"'), 'Expected the EPM surface switch to reuse the eng-mode-control SegmentedControl class');
    assert.ok(!surfaceControlSource.includes('data-onboarding-target'), 'The EPM surface switch must not carry the ENG mode onboarding target');
    assert.ok(dashboardSource.includes('<EpmSurfaceControl activeSurface={epmSurface}'), 'Expected App() to render the EPM surface switch');
    assert.ok(/scenarioSlot=\{scenarioSurfaceActive \? \(engWorkspaceConfigured && scenarioPlannerAvailable === true/.test(dashboardSource), 'Expected the Scenario slot to mount only on the Scenario surface of a configured workspace');
});

test('ENG task fetching effects are unreachable in EPM view', () => {
    assert.ok(fs.existsSync(engSprintDataPath), 'Expected ENG sprint data hook');
    assert.ok(engSprintDataSource.includes('fetchEngTasks(backendUrl'), 'Expected ENG task request wrapper in useEngSprintData.js');
    assert.ok(engSprintDataSource.includes('requestBacklogEpics(backendUrl'), 'Expected ENG backlog request wrapper in useEngSprintData.js');
    assert.ok(engSprintDataSource.includes('setProductTasksLoading(true)'), 'Expected product task loading state in useEngSprintData.js');
    assert.ok(engSprintDataSource.includes('setTechTasksLoading(true)'), 'Expected tech task loading state in useEngSprintData.js');
    assert.ok(!dashboardSource.includes('fetchEngTasks(BACKEND_URL'), 'Dashboard must not retain ENG task request wrapper markers');
    assert.ok(!dashboardSource.includes('requestBacklogEpics(BACKEND_URL'), 'Dashboard must not retain ENG backlog request wrapper markers');
    assertAllEngTaskEffectsGuarded();
});

test('EPM board fetches rollup with tab and sprint params while preserving active sprint gating', () => {
    const functions = getConstFunctionBodies(epmViewDataSource);
    const refreshEpmRollupSource = functions.get('refreshEpmRollup') || '';
    const noSprintGuardIndex = refreshEpmRollupSource.indexOf("epmTab === 'active' && !selectedSprint");
    const projectsPendingGuardIndex = refreshEpmRollupSource.indexOf('if (epmProjectsPendingSelectionRef.current) {');
    const requestIdIncrementIndex = refreshEpmRollupSource.indexOf('epmRollupRequestIdRef.current += 1;');
    assert.ok(fs.existsSync(epmViewDataPath), 'Expected useEpmViewData.js to own EPM view data fetching');
    assert.ok(epmViewDataSource.includes('fetchEpmProjectRollup(backendUrl, currentProjectId'), 'Expected EPM hook to fetch the rollup endpoint through wrapper');
    assert.ok(epmViewDataSource.includes('fetchEpmAllProjectsRollup(backendUrl'), 'Expected EPM hook to fetch the aggregate rollup endpoint through wrapper');
    assert.ok(epmViewDataSource.includes('tab: epmTab'), 'Expected EPM rollup wrapper call to include current tab');
    assert.ok(epmViewDataSource.includes('sprint: selectedSprint'), 'Expected EPM rollup wrapper call to include selected sprint');
    assert.ok(epmApiSource.includes("const params = new URLSearchParams({ tab: effectiveTab })"), 'Expected EPM rollup request to include tab parameter');
    assert.ok(epmApiSource.includes("params.set('sprint', String(sprint))"), 'Expected EPM rollup request to include selected sprint');
    assert.ok(epmApiSource.includes('/api/epm/projects/rollup/all?${params.toString()}'), 'Expected aggregate EPM rollup request wrapper');
    assert.ok(epmViewDataSource.includes("epmTab === 'active' && !selectedSprint"), 'Expected active tab to require selectedSprint before rollup fetch');
    assert.ok(
        noSprintGuardIndex !== -1 && requestIdIncrementIndex !== -1 && noSprintGuardIndex < requestIdIncrementIndex,
        'Expected stale active-tab no-sprint callbacks not to invalidate newer EPM rollup requests'
    );
    const noSprintGuardSource = refreshEpmRollupSource.slice(
        noSprintGuardIndex,
        projectsPendingGuardIndex
    );
    assert.ok(
        !noSprintGuardSource.includes('setEpmRollupBoards(null)') &&
            !noSprintGuardSource.includes('setEpmRollupTree(null)'),
        'Expected stale active-tab no-sprint callbacks not to clear rendered EPM rollup boards'
    );
    assert.ok(
        projectsPendingGuardIndex !== -1 && requestIdIncrementIndex !== -1 && projectsPendingGuardIndex < requestIdIncrementIndex,
        'Expected project-metadata wait callbacks not to invalidate newer EPM rollup requests'
    );
});

test('EPM project metadata fetch is scoped to the current lifecycle tab', () => {
    assert.ok(
        epmApiSource.includes('new URLSearchParams()') && epmApiSource.includes("params.set('tab', String(tab))"),
        'Expected EPM projects wrapper to add tab query parameter when provided'
    );
    assert.ok(
        epmViewDataSource.includes('fetchEpmProjects(backendUrl, { tab, subGoalKeys: runtimeEpmSubGoalKeys, signal: readController.signal, suppressAbortResult: true })'),
        'Expected EPM hook project metadata fetches to pass the current EPM tab'
    );
    assert.ok(
        epmViewDataSource.includes('const refreshEpmProjects = React.useCallback(async (options = {}) => {') &&
            epmViewDataSource.includes('const tab = options.tab || epmTab;'),
        'Expected refreshEpmProjects to default to the current EPM tab'
    );
    assert.ok(
        epmViewDataSource.includes('}, [selectedView, epmConfigLoaded, hasSavedEpmScope, epmSelectedProjectId, epmTab, runtimeEpmSubGoalKeys]);'),
        'Expected EPM view refresh effect to reload project metadata when the EPM tab changes'
    );
});

test('EPM initial all-project load warms project metadata before all-project rollup', () => {
    assert.ok(fs.existsSync(epmViewDataPath), 'Expected useEpmViewData.js to own EPM cold-load sequencing');
    const functions = getConstFunctionBodies(epmViewDataSource);
    const refreshEpmViewSource = functions.get('refreshEpmView') || '';
    const refreshEpmRollupSource = functions.get('refreshEpmRollup') || '';
    assert.ok(
        refreshEpmRollupSource.includes('if (!hasSavedEpmScope) {'),
        'Expected EPM rollup refresh to skip when saved EPM scope is not loaded'
    );
    assert.ok(
        refreshEpmRollupSource.includes('if (epmProjectsPendingSelectionRef.current) {'),
        'Expected EPM rollup refresh to wait while project metadata is loading'
    );
    assert.ok(
        epmViewDataSource.includes('void refreshEpmView();'),
        'Expected EPM view load effect to enter the combined refresh workflow'
    );
    assert.ok(
        refreshEpmViewSource.includes("if (epmSelectedProjectId === '') {"),
        'Expected explicit all-project branch in EPM view refresh'
    );
    const projectsIndex = refreshEpmViewSource.indexOf('await refreshEpmProjects();');
    const rollupIndex = refreshEpmViewSource.indexOf("await refreshEpmRollup(null, '');");
    assert.ok(projectsIndex !== -1, 'Expected all-project branch to fetch project metadata first');
    assert.ok(rollupIndex !== -1, 'Expected all-project branch to fetch aggregate rollup after metadata');
    assert.ok(projectsIndex < rollupIndex, 'Expected project metadata to warm cache before aggregate rollup');
    assert.ok(
        !epmViewDataSource.includes("if (epmSelectedProjectId === '') {\n                    void refreshEpmProjects({ background: true });"),
        'EPM bootstrap must not start a background project fetch that races aggregate rollup'
    );
});

test('EPM board bootstraps saved config from initial user config before loading projects', () => {
    const functions = getConstFunctionBodies(dashboardSource);
    const loadConfigSource = functions.get('loadConfig') || '';
    const hookFunctions = getConstFunctionBodies(epmViewDataSource);
    const refreshEpmRollupSource = hookFunctions.get('refreshEpmRollup') || '';
    const effects = getUseEffectBodies(dashboardSource);
    const hookEffects = getUseEffectBodies(epmViewDataSource);
    const epmViewLoadEffect = hookEffects.find(body => body.includes("if (selectedView !== 'epm') return;") && body.includes('void refreshEpmView();')) || '';

    const epmSettingsHookSource = readOwnerSource(['frontend/src/settings/useEpmSettings.js'], { anchor: 'export function useEpmSettings(' });
    assert.ok(
        epmSettingsHookSource.includes('const [epmConfigLoaded, setEpmConfigLoaded] = useState(false);'),
        'Expected explicit EPM config loaded state'
    );
    assert.ok(
        epmSettingsHookSource.includes('const applySavedEpmConfig = (config) => {'),
        'Expected shared helper for applying saved EPM config'
    );
    assert.ok(
        loadConfigSource.includes('applySavedEpmConfig(config.viewConfig?.view?.epm || config.epm);'),
        'Expected main user config load to prefer the authenticated user-owned saved EPM config'
    );
    assert.ok(
        refreshEpmRollupSource.includes('if (!epmConfigLoaded) {'),
        'Expected rollup refresh to wait for saved EPM config bootstrap'
    );
    assert.ok(
        epmViewLoadEffect.includes('if (!epmConfigLoaded) return;'),
        'Expected EPM view load effect to wait for saved EPM config bootstrap'
    );
    assert.ok(
        epmViewDataSource.includes('}, [selectedView, epmConfigLoaded, hasSavedEpmScope, epmSelectedProjectId, epmTab, runtimeEpmSubGoalKeys]);'),
        'Expected EPM view load effect to rerun after config bootstrap and tab changes'
    );
});

test('EPM defaults to all projects and exposes sprint controls in Active', () => {
    assert.ok(fs.existsSync(epmControlsPath), 'Expected EPM controls component');
    const pickerSnippet = getConstFunctionBodies(epmControlsSource).get('renderEpmProjectPicker') || '';
    assert.ok(pickerSnippet, 'Expected EPM project picker renderer');
    assert.ok(pickerSnippet.includes('All projects'), 'Expected blank EPM project selection to mean All projects');
    assert.ok(!pickerSnippet.includes('Select project...'), 'Did not expect single-project placeholder copy');
    assert.ok(epmViewDataSource.includes("epmSelectedProjectId === ''"), 'Expected explicit all-projects branch for blank EPM project selection');
    assert.ok(dashboardSource.includes("shouldUseEpmSprint(epmTab) && renderSprintControl('main')"), 'Expected EPM Active main controls to render the sprint selector');
    assert.ok(dashboardSource.includes("shouldUseEpmSprint(epmTab) && renderSprintControl('compact')"), 'Expected EPM Active compact controls to render the sprint selector');
    assert.ok(
        epmViewDataSource.includes("currentProject.matchState === 'metadata-only' && !currentProject.label"),
        'Expected metadata-only shortcut to apply only when no label is present'
    );
    assert.ok(
        epmViewDataSource.indexOf("epmTab === 'active' && !selectedSprint") <
            epmViewDataSource.indexOf("currentProject.matchState === 'metadata-only' && !currentProject.label"),
        'Expected sprint-required guard to run before metadata-only rendering'
    );
    assert.ok(
        dashboardSource.includes('flattenEpmRollupBoardsForDependencies'),
        'Expected EPM rollup issues to feed the dependency lookup task list'
    );
    assert.ok(
        epmRollupPanelSource.includes("from '../issues/IssueCard.jsx';"),
        'Expected EPM rollup panel to render the shared issue card directly'
    );
    assert.ok(!epmRollupPanelSource.includes('renderEpicBlock'), 'EPM rollup panel must not depend on dashboard ENG render callbacks');
    assert.ok(
        dashboardSource.includes("const shouldRenderIssueDependencies = (selectedView === 'eng' || selectedView === 'epm') && showDependencies"),
        'Expected EPM to show the same dependency pills, strips, and focus details as ENG'
    );
});

test('ENG and EPM issue cards use shared issue components without EPM importing dashboard code', () => {
    assert.ok(fs.existsSync(issueCardPath), 'Expected shared IssueCard component');
    assert.ok(fs.existsSync(issueDependenciesPath), 'Expected shared IssueDependencies component');
    assert.ok(issueCardSource.includes("from './IssueDependencies.jsx';"), 'Expected IssueCard to compose IssueDependencies');
    assert.ok(issueCardSource.includes('<StatusPill'), 'Expected IssueCard to preserve status pill rendering');
    assert.ok(issueCardSource.includes('className="task-header"'), 'Expected IssueCard to preserve task header structure');
    assert.ok(issueCardSource.includes('className="task-team"'), 'Expected IssueCard to preserve team label structure');
    assert.ok(issueDependenciesSource.includes('dependency-pill-stack'), 'Expected dependency pills in IssueDependencies');
    assert.ok(issueDependenciesSource.includes('dependency-strip'), 'Expected dependency strips in IssueDependencies');
    assert.ok(issueDependenciesSource.includes('dependency-missing'), 'Expected dependency focus details in IssueDependencies');
    assert.ok(dashboardSource.includes("from './issues/IssueCard.jsx';"), 'Expected dashboard ENG renderer to import shared IssueCard');
    assert.ok(epmRollupPanelSource.includes("from '../issues/IssueCard.jsx';"), 'Expected EPM renderer to import shared IssueCard');
    assert.ok(!epmRollupPanelSource.includes("from '../dashboard"), 'EPM must not import dashboard modules');
    assert.ok(!epmRollupPanelSource.includes('buildEpmEngEpicGroup'), 'EPM must not adapt rollups through ENG epic groups');
    assert.ok(!epmViewSource.includes('renderEpicBlock'), 'EPM view shell must not pass dashboard ENG render callbacks');
});

test('EPM project identity positions use project id only', () => {
    assert.ok(fs.existsSync(epmControlsPath), 'Expected EPM controls component');
    assert.ok(helperSource.includes("return String(project?.id || '').trim()"), 'Expected project identity helper to use project.id only');
    assert.ok(!helperSource.includes('project?.id || project?.homeProjectId'), 'Expected no homeProjectId fallback in identity helper');

    const selectedLookupSnippet = getSnippetBetween(
        epmViewDataSource,
        'const selectedEpmProject = visibleEpmProjects.find',
        'const filteredEpmProjects'
    );
    assert.ok(selectedLookupSnippet.includes('getEpmProjectIdentity(project) === epmSelectedProjectId'), 'Expected selected lookup to use project id identity helper');
    assert.ok(!selectedLookupSnippet.includes('homeProjectId'), 'Expected selected lookup not to reference homeProjectId');

    const rollupFetchSnippet = getSnippetBetween(
        epmViewDataSource,
        'const refreshEpmRollup = React.useCallback',
        'const loadArchivedEpmProjectRollup = React.useCallback'
    );
    assert.ok(rollupFetchSnippet.includes('getEpmProjectIdentity(currentProject)'), 'Expected rollup URL id to come from project id identity helper');
    assert.ok(rollupFetchSnippet.includes('fetchEpmProjectRollup(backendUrl, currentProjectId'), 'Expected rollup request to use current project id');
    assert.ok(epmApiSource.includes('encodeURIComponent(projectId)}/rollup'), 'Expected rollup URL wrapper to encode current project id');
    assert.ok(!rollupFetchSnippet.includes('homeProjectId'), 'Expected rollup URL path logic not to reference homeProjectId');

    const pickerSnippet = getConstFunctionBodies(epmControlsSource).get('renderEpmProjectPicker') || '';
    assert.ok(pickerSnippet, 'Expected EPM project picker renderer');
    assert.ok(epmViewDataSource.includes('const projects = visibleEpmProjects.filter(project => getEpmProjectIdentity(project));'), 'Expected picker source to omit projects with no project.id');
    assert.ok(pickerSnippet.includes('const projectId = getEpmProjectIdentity(project)'), 'Expected picker option key/value to use project id identity helper');
    assert.ok(pickerSnippet.includes('key={projectId}'), 'Expected picker option key to use project id');
    assert.ok(pickerSnippet.includes('data-project-id={projectId}'), 'Expected picker option value to use project id');
    assert.ok(!pickerSnippet.includes('homeProjectId'), 'Expected picker identity logic not to reference homeProjectId');
});

test('EPM rollup renderer branches on metadata, empty, truncated, and tree states', () => {
    assert.ok(epmRollupPanelSource.includes("epmRollupTree?.kind === 'metadataOnly'"), 'Expected metadata-only rollup branch in EpmRollupPanel.jsx');
    assert.ok(epmRollupPanelSource.includes('Open Settings'), 'Expected metadata-only branch to show OPEN SETTINGS CTA');
    assert.ok(epmRollupPanelSource.includes("epmRollupTree?.kind === 'emptyRollup'"), 'Expected empty rollup branch in EpmRollupPanel.jsx');
    assert.ok(epmRollupPanelSource.includes('No issues match this label in the current scope'), 'Expected distinct empty rollup message');
    assert.ok(epmRollupPanelSource.includes("epmRollupTree?.kind !== 'tree'"), 'Expected populated tree guard in EpmRollupPanel.jsx');
    assert.ok(epmRollupPanelSource.includes('This rollup is truncated; narrow the label or Jira scope.'), 'Expected truncated rollup warning');
});

test('EPM rollup renderer groups Initiative to Epic to Story and keeps orphans under Project', () => {
    assert.ok(epmRollupPanelSource.includes('tree.initiatives.map'), 'Expected initiatives to be rendered from rollup tree');
    assert.ok(epmRollupPanelSource.includes('initiativeNode.epics.map'), 'Expected epics to be rendered under initiatives');
    assert.ok(epmRollupPanelSource.includes('renderEpmEpicBlock(epicNode)'), 'Expected EPM epics to use shared issue card renderer');
    assert.ok(epmRollupPanelSource.includes('tree.rootEpics.map'), 'Expected root epics to render directly under Project');
    assert.ok(epmRollupPanelSource.includes('tree.orphanStories'), 'Expected orphan stories to render directly under Project');
    assert.ok(epmRollupPanelSource.includes('Project stories'), 'Expected orphan stories section under Project');
    assert.ok(epmRollupPanelSource.includes("key: 'NO_EPIC'") && epmRollupPanelSource.includes('renderKey: key'), 'Expected story-only groups to keep unique React keys without linking synthetic Jira issue keys');
});

test('EPM portfolio project header separates collapse control from metadata', () => {
    const headerSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderPortfolioHeader = (project) => {',
        'const renderProjectRollupToggle = (project, collapsed, tree) => ('
    );
    const toggleSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderProjectRollupToggle = (project, collapsed, tree) => (',
        'const buildDuplicateClusters = () => {'
    );

    assert.ok(headerSource.includes('className={`epm-project-board-header ${collapsed ? \'is-collapsed\' : \'\'}`}'), 'Expected project header wrapper');
    assert.ok(headerSource.includes('className="epm-project-board-meta"'), 'Expected project metadata wrapper outside the toggle');
    assert.ok(headerSource.includes('className="epm-project-board-title-meta"'), 'Expected right-side table-style metadata wrapper');
    assert.ok(headerSource.includes('className="epm-project-board-name-link"'), 'Expected project name to own the Home link');
    assert.ok(headerSource.includes('className="epm-project-board-home-icon"'), 'Expected project header to show the Home project icon');
    assert.ok(!headerSource.includes('project.label') && !headerSource.includes('className="epic-key"'), 'Expected the project board header not to render the Jira label');
    assert.ok(headerSource.includes('Project status: ${projectStatus}'), 'Expected project status to be labeled as project-level metadata');
    assert.ok(headerSource.includes('renderProjectTargetDate(project)'), 'Expected project metadata to include target date support');
    assert.ok(headerSource.includes('renderProjectOwner(project)'), 'Expected project metadata to include owner support');
    const titleMetaSource = getSnippetBetween(
        headerSource,
        'className="epm-project-board-title-meta"',
        'className="epm-project-board-meta"'
    );
    assert.ok(titleMetaSource.indexOf('Project status: ${projectStatus}') < titleMetaSource.indexOf('{projectOwner}'), 'Expected owner to sit inline after the project status');
    assert.ok(!headerSource.includes('className="epm-project-board-toggle"'), 'Project header must not contain the Jira rollup disclosure');
    assert.ok(toggleSource.includes('className="epm-project-board-rollup-control"'), 'Expected a dedicated rollup control row');
    assert.ok(toggleSource.includes('className="epm-project-board-toggle"'), 'Expected a dedicated project board toggle button');
    assert.ok(toggleSource.includes('epm-project-board-toggle-label">Jira rollup'), 'Expected toggle label to clarify the controlled Jira rollup');
    assert.ok(toggleSource.includes("aria-expanded={!collapsed}"), 'Expected rollup disclosure to expose expanded state');
    assert.ok(toggleSource.includes('onClick={(event) => toggleCollapsed(project, event)}'), 'Expected single-project rollup clicks to pass the clicked control for scroll targeting');
    assert.ok(epmRollupPanelSource.includes("event?.currentTarget?.closest?.('.epm-project-board')"), 'Expected single-project rollup clicks to resolve the project board as the scroll target');
    assert.ok(epmRollupPanelSource.includes("projectBoard.scrollIntoView({"), 'Expected single-project rollup clicks to scroll the project board into view');
    assert.ok(epmRollupPanelSource.includes("block: 'start'"), 'Expected project board scroll to align to the top of the project');
    assert.ok(dashboardCssSource.includes("scroll-margin-top: calc(var(--compact-header-offset, 0px) + 0.75rem);"), 'Expected project board scroll target to account for sticky EPM controls');
    assert.ok(!toggleSource.includes('epm-project-board-link'), 'Project Home link must not be nested inside the toggle button');
    assert.ok(!toggleSource.includes('epm-project-board-update'), 'Project update text must not be nested inside the toggle button');
    assert.ok(!toggleSource.includes('<a'), 'Project toggle button must not contain nested anchors');
    assert.ok(dashboardCssSource.includes('.epm-project-board-toggle'), 'Expected CSS for the dedicated project board toggle');
    assert.ok(dashboardCssSource.includes('.epm-project-board-meta'), 'Expected CSS for bounded project board metadata');
});

test('EPM portfolio update line renders below the project header with relative date fallback', () => {
    const headerSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderPortfolioHeader = (project) => {',
        'const renderProjectRollupToggle = (project, collapsed, tree) => ('
    );
    const headerCloseIndex = headerSource.indexOf('</div>');
    const updateIndex = headerSource.indexOf('renderProjectUpdate(updateLine)');
    assert.ok(epmRollupPanelSource.includes('epm-project-board-update${freshnessClassName}'), 'Expected visible project board update line');
    assert.ok(updateIndex > headerCloseIndex, 'Project update line must render after the header wrapper');

    const metaStart = headerSource.indexOf('className="epm-project-board-meta"');
    const metaEnd = headerSource.indexOf('</div>', metaStart);
    const metaSource = headerSource.slice(metaStart, metaEnd);
    assert.ok(!metaSource.includes('epm-project-board-update'), 'Project update line must not live inside metadata');
    assert.ok(epmRollupPanelSource.includes('buildEpmProjectUpdateLine(project)'), 'Expected board update line to use shared relative-date helper');
    assert.ok(epmRollupPanelSource.includes('title={updateLine.title || undefined}'), 'Expected exact update date on hover');
    assert.ok(helperSource.includes('export function buildEpmProjectUpdateLine'), 'Expected shared EPM project update line helper');
});

test('EPM portfolio update line preserves formatted Home update HTML safely', () => {
    assert.ok(epmRollupPanelSource.includes('epm-project-board-update-row${freshnessClassName}'), 'Expected project update row to remain fully readable in collapsed project rows');
    assert.ok(!epmRollupPanelSource.includes("epm-project-board-update-row ${collapsed ? 'is-collapsed' : ''}"), 'Collapsed project rows must not truncate the project update');
    assert.ok(epmRollupPanelSource.includes('updateLine.messageHtml'), 'Expected update renderer to branch on formatted Home update HTML');
    assert.ok(!epmRollupPanelSource.includes('!collapsed && updateLine.messageHtml'), 'Formatted Home update HTML should remain visible in collapsed project rows');
    assert.ok(epmRollupPanelSource.includes('dangerouslySetInnerHTML={{ __html: updateLine.messageHtml }}'), 'Expected formatted update HTML to be injected from sanitized server output');
    const updateRendererSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderProjectUpdate = (updateLine) => {',
        'const renderPortfolioHeader = (project) => {'
    );
    assert.ok(updateRendererSource.includes('epm-project-board-update-date'), 'Expected relative date label in the update bubble');
    assert.ok(
        updateRendererSource.indexOf('epm-project-board-update-date') < updateRendererSource.indexOf('epm-project-board-update-copy'),
        'Expected relative date label to render above the update copy'
    );
    assert.ok(helperSource.includes('messageHtml'), 'Expected shared update helper to expose formatted update HTML');
    assert.ok(helperSource.includes('line.author = author'), 'Expected shared update helper to expose the Home update author');
    assert.ok(updateRendererSource.includes('epm-project-board-update-author'), 'Expected Home update author beside the relative date');
    assert.ok(
        updateRendererSource.indexOf('epm-project-board-update-date') < updateRendererSource.indexOf('epm-project-board-update-author'),
        'Expected author to render after the relative date label'
    );
    assert.ok(
        updateRendererSource.indexOf('epm-project-board-update-author') < updateRendererSource.indexOf('epm-project-board-update-copy'),
        'Expected author to render before the update copy'
    );
    assert.ok(helperSource.includes('message,'), 'Expected shared update helper to expose plain message without the date');
});

test('EPM portfolio update line exposes freshness state for stale or missing Home updates', () => {
    assert.ok(helperSource.includes('EPM_PROJECT_UPDATE_STALE_DAYS = 14'), 'Expected two-week Home update freshness threshold');
    assert.ok(helperSource.includes('buildEpmProjectUpdateFreshness'), 'Expected shared update helper to classify freshness');
    assert.ok(helperSource.includes("state: 'stale'"), 'Expected stale Home update state');
    assert.ok(helperSource.includes("state: 'missing'"), 'Expected missing Home update state');
    assert.ok(helperSource.includes('freshness'), 'Expected update line to expose freshness metadata');
});

test('EPM portfolio renders visible stale and missing update signals', () => {
    assert.ok(epmRollupPanelSource.includes('epm-project-board-update-freshness'), 'Expected visible freshness badge in the project update row');
    assert.ok(epmRollupPanelSource.includes('is-${freshnessState}'), 'Expected update row to receive freshness state classes');
    assert.ok(dashboardCssSource.includes('.epm-project-board-update.is-stale .epm-project-board-update-date'), 'Expected stale update date to be styled');
    assert.ok(!dashboardCssSource.includes('.epm-project-board-update.is-stale .epm-project-board-update-copy'), 'Stale update copy should not get the red date treatment');
    assert.ok(dashboardCssSource.includes('.epm-project-board-update-freshness.is-missing'), 'Expected missing update badge styling');
});

test('EPM portfolio update line links to the specific Home update', () => {
    const updateRendererSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderProjectUpdate = (updateLine) => {',
        'const renderPortfolioHeader = (project) => {'
    );
    assert.ok(helperSource.includes('const updateUrl = String(project?.latestUpdateUrl || \'\').trim();'), 'Expected shared update helper to read the latest Home update URL');
    assert.ok(helperSource.includes('line.url = updateUrl'), 'Expected shared update helper to expose the latest Home update URL');
    assert.ok(updateRendererSource.includes('const updateHref = String(updateLine.url || \'\').trim();'), 'Expected update renderer to normalize the update URL');
    assert.ok(updateRendererSource.includes('className="epm-project-board-update-meta epm-project-board-update-meta-link"'), 'Expected the top update metadata to be a link when Home exposes a URL');
    assert.ok(updateRendererSource.includes('href={updateHref}'), 'Expected update links to target the specific Home update URL');
    assert.ok(updateRendererSource.includes('className="epm-project-board-update-more"'), 'Expected detailed Home updates to show a More details link');
    assert.ok(updateRendererSource.includes('More details'), 'Expected explicit More details link copy');
});

test('EPM project hover states document and enforce accessible contrast', () => {
    assert.ok(
        dashboardCssSource.includes('EPM hover contrast principle:'),
        'Expected CSS to document the EPM hover contrast principle'
    );
    assert.ok(
        !dashboardCssSource.includes('--epm-project-radius:'),
        'Expected EPM project reading layout to remove the old boxed-surface radius token'
    );
    assert.ok(
        !dashboardCssSource.includes('border-radius: 18px 18px 18px 5px;'),
        'Expected update bubble to avoid bespoke large/tail rounding'
    );
    assert.ok(
        !dashboardCssSource.includes('.epm-project-board-toggle:hover .epm-project-board-name'),
        'Expected icon-only toggle hover not to depend on the project title being inside the button'
    );
    const toggleHover = dashboardCssSource.match(/\.epm-project-board-toggle:hover:where\(:not\(:disabled\)\):where\(:not\(\[aria-disabled="true"\]\)\)\s*\{([^}]+)\}/);
    assert.ok(toggleHover, 'Expected enabled-only EPM ordinary button hover');
    assert.match(toggleHover[1], /box-shadow:\s*var\(--hover-overlay\), var\(--hover-ring\)/);
    assert.doesNotMatch(toggleHover[1], /transform|background|0 2px 8px/);
    assert.ok(
        dashboardCssSource.includes('.epm-project-board-body::before'),
        'Expected expanded project rail to live in the body away from the disclosure button'
    );
    assert.ok(
        !dashboardCssSource.includes('.epm-project-board::before'),
        'Expected project rail not to collide with the disclosure button at board level'
    );
});

test('EPM rollup helper dedupes by issue key before rendering', () => {
    assert.ok(helperSource.includes('const seenKeys = new Set()'), 'Expected rollup tree builder to track seen issue keys');
    assert.ok(helperSource.includes('seenKeys.has(key)'), 'Expected rollup tree builder to skip duplicate issue keys');
    assert.ok(helperSource.includes('seenKeys.add(key)'), 'Expected rollup tree builder to remember rendered issue keys');
});

test('EPM project helper uses strict backlog and archived lifecycle buckets', () => {
    assert.ok(helperSource.includes("normalizedTab === 'active'"), 'Expected active tab to own custom all project visibility');
    assert.ok(helperSource.includes("ACTIVE_EPM_PROJECT_STATES = new Set(['pending', 'on track', 'at risk', 'off track'])"), 'Expected active tab to include pending and active Home states');
    assert.ok(helperSource.includes("BACKLOG_EPM_PROJECT_STATES = new Set(['paused', 'todo', 'to do'])"), 'Expected backlog lifecycle bucket to keep paused and todo states explicit');
    assert.ok(!helperSource.includes("isPendingEpmProject(project)"), 'Expected Pending Home projects to stay out of Backlog');
    assert.ok(helperSource.includes("ARCHIVED_EPM_PROJECT_STATES"), 'Expected archived tab to be limited to archived/completed states');
    assert.ok(helperSource.includes('filterEpmRollupBoardsForSearch'), 'Expected EPM board search helper');
});

test('EPM archived portfolio boards lazy-load Jira rollups on expand', () => {
    assert.ok(dashboardSource.includes("epmTab === 'archived'") && dashboardSource.includes('setEpmCollapsedProjectIds'), 'Expected archived boards to initialize collapsed from dashboard state');
    assert.ok(epmRollupPanelSource.includes('onProjectExpand(project)'), 'Expected project expand callback in EpmRollupPanel.jsx');
    assert.ok(dashboardSource.includes('loadArchivedEpmProjectRollup'), 'Expected archived lazy rollup loader in dashboard.jsx');
    assert.ok(epmViewDataSource.includes('fetchEpmProjectRollup(backendUrl, projectId'), 'Expected archived expand to fetch the per-project rollup');
});

test('ENG status transition hook exposes no EPM helper and stays isolated from the EPM module', () => {
    const engStatusHookPath = path.join(__dirname, '..', 'frontend', 'src', 'eng', 'useEngStatusTransitions.js');
    assert.ok(fs.existsSync(engStatusHookPath), 'Expected frontend/src/eng/useEngStatusTransitions.js to exist');
    const engStatusHookSource = fs.readFileSync(engStatusHookPath, 'utf8');

    assert.doesNotMatch(engStatusHookSource, /from\s+['"](\.\.\/)+epm\//, 'ENG status transition hook must not import from frontend/src/epm');
    assert.doesNotMatch(engStatusHookSource, /export\s+(async\s+)?function\s+\w*[Ee]pm\w*/, 'ENG status transition hook must not export an EPM helper');
    assert.doesNotMatch(engStatusHookSource, /export\s+const\s+\w*[Ee]pm\w*/, 'ENG status transition hook must not export an EPM helper');
});

test('EPM stays view-only: no transition imports, no status-transition props on EPM issue cards', () => {
    const statusMenuPath = path.join(__dirname, '..', 'frontend', 'src', 'issues', 'StatusTransitionMenu.jsx');
    const statusMenuSource = fs.existsSync(statusMenuPath) ? fs.readFileSync(statusMenuPath, 'utf8') : '';

    // EPM view and rollup panel must never import the Jira transition API, the ENG
    // status-transition hook, or render the ENG status transition menu.
    for (const [label, source] of [['EpmView.jsx', epmViewSource], ['EpmRollupPanel.jsx', epmRollupPanelSource]]) {
        assert.ok(!source.includes('jiraIssueApi'), `${label} must not import the Jira issue transition API`);
        assert.ok(!source.includes('useEngStatusTransitions'), `${label} must not import the ENG status transition hook`);
        assert.ok(!source.includes('StatusTransitionMenu'), `${label} must not render the ENG status transition menu`);
    }

    // renderEpmIssueCard enumerates props and must pass no status-transition wiring.
    const renderEpmIssueCardSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderEpmIssueCard = (task) => {',
        'const renderEpmIssueGroup'
    );
    for (const forbidden of [
        'statusTransition',
        'onOpenStatusTransition',
        'onCloseStatusTransition',
        'onSubmitStatusTransition',
        "sourceSurface='epm'",
        'sourceSurface="epm"',
    ]) {
        assert.ok(!renderEpmIssueCardSource.includes(forbidden), `renderEpmIssueCard must not pass ${forbidden} into IssueCard`);
    }

    // The shared IssueCard defaults the transition surface off so EPM needs no extra guard.
    assert.ok(issueCardSource.includes('statusTransitionEnabled = false'), 'IssueCard must default statusTransitionEnabled to false');

    // The status transition menu is presentational and must not import API/hook either,
    // so importing IssueCard into EPM never drags the transition API into the EPM bundle.
    assert.ok(statusMenuSource, 'Expected shared StatusTransitionMenu component');
    assert.ok(!statusMenuSource.includes('jiraIssueApi'), 'StatusTransitionMenu must not import the transition API');
    assert.ok(!statusMenuSource.includes('useEngStatusTransitions'), 'StatusTransitionMenu must not import the transition hook');
});

test('EPM stays view-only: no priority-transition imports, no priority-transition props on EPM issue cards', () => {
    const priorityMenuPath = path.join(__dirname, '..', 'frontend', 'src', 'issues', 'PriorityTransitionMenu.jsx');
    const priorityMenuSource = fs.existsSync(priorityMenuPath) ? fs.readFileSync(priorityMenuPath, 'utf8') : '';

    // EPM view and rollup panel must never import the ENG priority transition hook or
    // render the ENG priority transition menu.
    for (const [label, source] of [['EpmView.jsx', epmViewSource], ['EpmRollupPanel.jsx', epmRollupPanelSource]]) {
        assert.ok(!source.includes('useEngPriorityTransitions'), `${label} must not import the ENG priority transition hook`);
        assert.ok(!source.includes('PriorityTransitionMenu'), `${label} must not render the ENG priority transition menu`);
    }

    // renderEpmIssueCard enumerates props and must pass no priority-transition wiring, and
    // the EPM issue board must never hand-roll the interactive trigger's data attribute.
    const renderEpmIssueCardSource = getSnippetBetween(
        epmRollupPanelSource,
        'const renderEpmIssueCard = (task) => {',
        'const renderEpmIssueGroup'
    );
    for (const forbidden of [
        'priorityTransition',
        'onOpenPriorityTransition',
        'onClosePriorityTransition',
        'onSubmitPriorityTransition',
        'data-priority-transition-trigger',
    ]) {
        assert.ok(!renderEpmIssueCardSource.includes(forbidden), `renderEpmIssueCard must not pass ${forbidden} into IssueCard`);
    }

    // The shared IssueCard defaults the transition surface off so EPM needs no extra guard.
    assert.ok(issueCardSource.includes('priorityTransitionEnabled = false'), 'IssueCard must default priorityTransitionEnabled to false');

    // The priority transition menu is presentational and must not import API/hook either,
    // so importing IssueCard into EPM never drags the priority API into the EPM bundle.
    assert.ok(priorityMenuSource, 'Expected shared PriorityTransitionMenu component');
    assert.ok(!priorityMenuSource.includes('jiraIssueApi'), 'PriorityTransitionMenu must not import the priority API');
    assert.ok(!priorityMenuSource.includes('useEngPriorityTransitions'), 'PriorityTransitionMenu must not import the priority transition hook');
});

test('EPM auth failures preserve visible projects and rollups and stop chained refreshes', () => {
    assert.ok(epmViewDataSource.includes('if (isAuthenticationRequiredError(err)) throw err;'));
    assert.ok(epmViewDataSource.match(/if \(isAuthenticationRequiredError\(err\)\) return;/g).length >= 2);
    const aggregateRequest = epmViewDataSource.indexOf('const payload = await fetchEpmAllProjectsRollup');
    const aggregateClear = epmViewDataSource.indexOf('setEpmRollupTree(null);', aggregateRequest);
    assert.ok(aggregateClear > aggregateRequest, 'aggregate state clears only after a successful response');
    const projectRequest = epmViewDataSource.indexOf('const payload = await fetchEpmProjectRollup(backendUrl, currentProjectId');
    const projectClear = epmViewDataSource.indexOf('setEpmRollupBoards(null);', projectRequest);
    assert.ok(projectClear > projectRequest, 'selected-project state clears only after a successful response');
});

function loadAutomaticEpmOwner() {
    const esbuild = require('esbuild');
    const setters = [], states = [], refs = []; let stateIndex=0, refIndex=0;
    const fakeReact = { useState(initial) { const index=stateIndex++; if (!(index in states)) states[index]=typeof initial==='function'?initial():initial; return [states[index], next=>{setters.push({index,value:next});states[index]=typeof next==='function'?next(states[index]):next;}]; }, useRef(value) { const index=refIndex++; return refs[index] ||= {current:value}; }, useMemo: fn=>fn(), useCallback: fn=>fn, useEffect(){} };
    const code=esbuild.buildSync({entryPoints:[epmViewDataPath],bundle:true,write:false,format:'cjs',platform:'node',external:['react']}).outputFiles[0].text;
    const module={exports:{}}; new Function('module','exports','require',code)(module,module.exports,name=>name==='react'?fakeReact:require(name));
    return {useEpmViewData:module.exports.useEpmViewData,setters, render(props) { stateIndex=0;refIndex=0;return module.exports.useEpmViewData(props); }};
}
for (const failure of [null, 'null', '500', '403', '409', '429']) test(`EPM automatic transaction is silent and atomic for ${failure || 'success'}`, async () => {
    const {useEpmViewData,setters}=loadAutomaticEpmOwner(); const calls=[]; let home=0, leases=0;
    const prior=global.fetch;
    global.fetch=async (url,options)=>{
        calls.push({url,options});
        if(failure==='500')return new Response('{}',{status:500});
        if(failure==='403')return new Response(JSON.stringify({error:'home_access_denied'}),{status:403});
        if(failure==='409')return new Response(JSON.stringify({error:'epm_scope_required'}),{status:409});
        if(failure==='429')return new Response('{}',{status:429});
        return new Response(JSON.stringify(url.includes('/rollup')?{projects:[],duplicates:{}}:failure==='null'?null:{projects:[{id:'synthetic',tabBucket:'active',label:'synthetic_label'}],cacheHit:false}),{status:200});
    };
    const owner=useEpmViewData({backendUrl:'http://synthetic',selectedView:'epm',epmConfigLoaded:true,hasSavedEpmScope:true,selectedSprint:'synthetic-sprint',epmProjectSearch:'',epmProjectSort:'name',searchQuery:'',onHomeAccessDenied:()=>home++});
    try {
        const checks=await owner.refreshEpmView({job:{shouldApply:()=>true,signal:new AbortController().signal,pendingSources:['epm_projects','epm_rollup']},issueEditState:{beginRead(){leases++;return {};},finishRead(){leases--;},isCurrentAggregateRead:()=>true}});
        assert.ok(Array.isArray(checks)); assert.equal(home,failure==='403'?1:0);assert.equal(leases,0);
        assert.equal(setters.some(({index})=>[2,3,10,11].includes(index)),false,'no loading/error setters');
        if(!failure){assert.equal(calls.length,2);assert.ok(calls[0].url.includes('/projects?tab=active'));assert.ok(calls[1].url.includes('/rollup/all?tab=active&sprint=synthetic-sprint'));assert.equal(checks[0].checkKind,'forced');assert.equal(checks[1].checkKind,'unknown');}
        else {assert.equal(setters.length,0);assert.equal(calls.length,1);assert.equal(checks[0].status,failure==='403'?'denied':failure==='429'?'rate_limited':'failed');}
    } finally {global.fetch=prior;}
});

// Successful metadata is authoritative membership; a retained missing selection cannot authorize a rollup read.
test('EPM automatic authoritative selected-project removal clears canonical rollup without fallback read', async () => {
    const {useEpmViewData,setters}=loadAutomaticEpmOwner(), calls=[], prior=global.fetch;
    global.fetch=async url=>{calls.push(url);return new Response(JSON.stringify({projects:[],cacheHit:false}));};
    const owner=useEpmViewData({backendUrl:'http://synthetic',initialEpmSelectedProjectId:'synthetic-removed',selectedView:'epm',epmConfigLoaded:true,hasSavedEpmScope:true,selectedSprint:'synthetic-sprint',epmProjectSearch:'',epmProjectSort:'name',searchQuery:''});
    try {
        const checks=await owner.refreshEpmView({job:{shouldApply:()=>true,signal:new AbortController().signal,pendingSources:['epm_projects','epm_rollup']}});
        assert.equal(calls.length,1,'never request removed selected Project or All Projects');
        assert.deepEqual(setters.find(({index})=>index===1).value,[]);
        assert.equal(setters.find(({index})=>index===5).value,null);
        assert.equal(setters.find(({index})=>index===6).value,null);
        assert.equal(setters.some(({index})=>index===4),false,'retain selected Project id');
        assert.equal(checks.find(check=>check.source==='epm_rollup').status,'denied');
    } finally {global.fetch=prior;}
});

test('EPM automatic current-job retirement rejects staged metadata and rollup and closes lease', async () => {
    const {useEpmViewData,setters}=loadAutomaticEpmOwner(), prior=global.fetch;let current=true,reads=0,leases=0;
    global.fetch=async url=>{reads++;if(url.includes('/rollup'))current=false;return new Response(JSON.stringify(url.includes('/rollup')?{projects:[],duplicates:{}}:{projects:[],cacheHit:false}));};
    const owner=useEpmViewData({backendUrl:'http://synthetic',selectedView:'epm',epmConfigLoaded:true,hasSavedEpmScope:true,selectedSprint:'synthetic-sprint',epmProjectSearch:'',epmProjectSort:'name',searchQuery:''});
    try {
        const checks=await owner.refreshEpmView({job:{shouldApply:()=>current,signal:new AbortController().signal,pendingSources:['epm_projects','epm_rollup']},issueEditState:{beginRead(){leases++;return {};},finishRead(){leases--;},isCurrentAggregateRead:()=>true}});
        assert.equal(reads,2);assert.equal(leases,0);assert.equal(setters.length,0);assert.ok(checks.every(check=>check.status==='ignored'));
    } finally {global.fetch=prior;}
});

test('EPM automatic All Projects successful empty metadata prevents cached rollup membership from returning', async () => {
    const {useEpmViewData,setters}=loadAutomaticEpmOwner(),prior=global.fetch;
    global.fetch=async url=>new Response(JSON.stringify(url.includes('/rollup')?{projects:[{project:{id:'removed',label:'synthetic_label',tabBucket:'active'},rollup:{initiatives:{},rootEpics:{},orphanStories:[]}}],duplicates:{}}:{projects:[],cacheHit:false}));
    const owner=useEpmViewData({backendUrl:'http://synthetic',selectedView:'epm',epmConfigLoaded:true,hasSavedEpmScope:true,selectedSprint:'synthetic-sprint',epmProjectSearch:'',epmProjectSort:'name',searchQuery:''});
    try {
        const checks=await owner.refreshEpmView({job:{shouldApply:()=>true,signal:new AbortController().signal,pendingSources:['epm_projects','epm_rollup']}});
        assert.deepEqual(setters.find(({index})=>index===1).value,[]);assert.deepEqual(setters.find(({index})=>index===6).value,[]);assert.equal(setters.find(({index})=>index===5).value,null);assert.ok(checks.every(check=>check.status==='ok'));
    } finally {global.fetch=prior;}
});

test('EPM Project picker uses accepted scoped metadata in both newly mounted surfaces', () => {
    const esbuild = require('esbuild'), React = require('react'), { renderToString } = require('react-dom/server');
    const code = esbuild.buildSync({ entryPoints: [epmControlsPath], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react'], loader: { '.jsx': 'jsx' }, jsx: 'transform', jsxFactory: 'React.createElement', jsxFragment: 'React.Fragment' }).outputFiles[0].text;
    const module = { exports: {} }; new Function('module', 'exports', 'require', code)(module, module.exports, require);
    const label = props => renderToString(React.createElement(module.exports.EpmControls, { selectedView: 'epm', epmTab: 'active', setEpmTab() {}, epmSelectedProjectId: 'synthetic-missing', selectedEpmProject: null, visibleEpmProjects: [], filteredEpmProjects: [], epmProjectDropdownRefs: { current: {} }, epmSortDropdownRefs: { current: {} }, epmSubGoalFilterDropdownRefs: { current: {} }, ...props }));
    const loaded = [{ id: 'synthetic-other', name: 'Synthetic Other' }];
    assert.ok(label({ epmProjectsLoading: true, visibleEpmProjects: loaded }).includes('Loading...'), 'loading shows Loading');
    assert.equal(label({ epmProjectsLoading: true, visibleEpmProjects: loaded }).includes('Project unavailable'), false);
    assert.equal(label({ epmProjectsLoading: false, visibleEpmProjects: [] }).includes('Project unavailable'), false, 'empty list must not flash unavailable');
    assert.ok(label({ epmProjectsLoading: false, visibleEpmProjects: [] }).includes('All projects'));
    assert.equal(label({ epmProjectsLoading: false, epmProjectsLoaded: false, visibleEpmProjects: loaded }).includes('Project unavailable'), false, 'another scope or a failed read does not establish absence');
    for (const surface of ['main', 'compact']) {
        assert.ok(label({ surface, epmProjectsLoading: false, epmProjectsLoaded: true, visibleEpmProjects: [] }).includes('Project unavailable'), 'accepted empty metadata establishes absence even on a fresh picker mount');
    }
    assert.ok(label({ epmProjectsLoading: false, epmProjectsLoaded: true, visibleEpmProjects: loaded }).includes('Project unavailable'), 'accepted list without the saved Project names it unavailable');
    assert.ok(label({ epmProjectsLoading: false, epmSelectedProjectId: '', visibleEpmProjects: loaded }).includes('All projects'));
});

test('EPM metadata acceptance belongs to the current owner scope and survives only background failures', async () => {
    const { render } = loadAutomaticEpmOwner(), prior = global.fetch;
    const props = { backendUrl: 'http://synthetic', initialEpmSelectedProjectId: 'synthetic-missing', selectedView: 'epm', epmConfigLoaded: true, hasSavedEpmScope: true, savedEpmSubGoalKeys: ['synthetic-goal-a', 'synthetic-goal-b'], selectedSprint: 'synthetic-sprint', epmProjectSearch: '', epmProjectSort: 'name', searchQuery: '', onServerConnectionFailure: () => true };
    const job = { shouldApply: () => true, signal: new AbortController().signal, pendingSources: ['epm_projects', 'epm_rollup'] };
    try {
        let owner = render(props);
        assert.equal(owner.epmProjectsLoaded, false);
        global.fetch = async () => new Response('{}', { status: 500 });
        await owner.refreshEpmProjects();
        owner = render(props);
        assert.equal(owner.epmProjectsLoaded, false, 'failed initial metadata cannot establish membership');
        global.fetch = async () => new Response(JSON.stringify({ projects: [], cacheHit: false }));
        await owner.refreshEpmView({ job });
        owner = render(props);
        assert.equal(owner.epmProjectsLoaded, true, 'accepted empty metadata is authoritative');
        global.fetch = async () => new Response('{}', { status: 500 });
        await owner.refreshEpmView({ job });
        owner = render(props);
        assert.equal(owner.epmProjectsLoaded, true, 'failed automatic work preserves accepted metadata');
        assert.equal(render({ ...props, backendUrl: 'http://synthetic-other' }).epmProjectsLoaded, false);
        assert.equal(render({ ...props, savedEpmSubGoalKeys: ['synthetic-goal-a'] }).epmProjectsLoaded, false, 'a changed saved scope has no accepted membership yet');
        owner.setEpmTab('backlog');
        assert.equal(render(props).epmProjectsLoaded, false, 'another lifecycle has no accepted membership yet');
        owner.setEpmTab('active');
        owner.setEpmSelectedSubGoalKeys(['synthetic-goal-a']);
        assert.equal(render(props).epmProjectsLoaded, false, 'another sub-goal scope has no accepted membership yet');
        owner.setEpmSelectedSubGoalKeys([]);
        owner = render(props);
        await owner.refreshEpmProjects();
        assert.equal(render(props).epmProjectsLoaded, false, 'foreground failure clears the discarded metadata evidence');
        global.fetch = async () => new Response(JSON.stringify({ projects: [], cacheHit: false }));
        await owner.refreshEpmProjects();
        owner = render(props);
        assert.equal(owner.epmProjectsLoaded, true, 'foreground success establishes membership too');
        owner.setEpmProjects([]);
        assert.equal(render(props).epmProjectsLoaded, false, 'external metadata clearing also clears its evidence');
    } finally { global.fetch = prior; }
});

// Explicit refresh paths share the automatic classifier: throttled/denied reads keep loaded content, a plain failure clears it,
// only home_access_denied invalidates the Home availability gate, and Settings-style copy never echoes a provider payload.
const explicitFailures = [
    { name: 'rate limited', status: 429, body: {}, keeps: true, invalidates: 0 },
    { name: 'home denied', status: 403, body: { error: 'home_access_denied' }, keeps: true, invalidates: 1 },
    { name: 'jira denied', status: 403, body: { error: 'jira_access_denied' }, keeps: true, invalidates: 0 },
    { name: 'failed', status: 502, body: { error: 'home_read_failed' }, keeps: false, invalidates: 0 },
];
for (const failure of explicitFailures) {
    test(`EPM explicit all-projects rollup refresh ${failure.name}: ${failure.keeps ? 'keeps' : 'clears'} content, invalidation ${failure.invalidates}`, async () => {
        const { useEpmViewData, setters } = loadAutomaticEpmOwner(), prior = global.fetch, originalError = console.error; let invalidations = 0;
        console.error = () => {};
        global.fetch = async url => url.includes('/rollup')
            ? new Response(JSON.stringify(failure.body), { status: failure.status })
            : new Response(JSON.stringify({ projects: [{ id: 'synthetic', tabBucket: 'active', label: 'synthetic_label' }], cacheHit: false }));
        const owner = useEpmViewData({ backendUrl: 'http://synthetic', selectedView: 'epm', epmConfigLoaded: true, hasSavedEpmScope: true, selectedSprint: 'synthetic-sprint', epmProjectSearch: '', epmProjectSort: 'name', searchQuery: '', onHomeAccessDenied: () => { invalidations += 1; } });
        try {
            await owner.refreshEpmView();
            assert.equal(invalidations, failure.invalidates);
            assert.equal(setters.some(({ index, value }) => index === 6 && value === null), !failure.keeps);
        } finally { global.fetch = prior; console.error = originalError; }
    });
    test(`EPM explicit project list refresh ${failure.name}: ${failure.keeps ? 'keeps' : 'clears'} the held projects and sets typed copy`, async () => {
        const { useEpmViewData, setters } = loadAutomaticEpmOwner(), prior = global.fetch, originalError = console.error; let invalidations = 0;
        console.error = () => {};
        global.fetch = async () => new Response(JSON.stringify({ ...failure.body, rawProviderDetail: 'synthetic-secret' }), { status: failure.status });
        const owner = useEpmViewData({ backendUrl: 'http://synthetic', selectedView: 'epm', epmConfigLoaded: true, hasSavedEpmScope: true, selectedSprint: 'synthetic-sprint', epmProjectSearch: '', epmProjectSort: 'name', searchQuery: '', onHomeAccessDenied: () => { invalidations += 1; } });
        try {
            await owner.refreshEpmProjects();
            assert.equal(invalidations, failure.invalidates);
            assert.equal(setters.some(({ index, value }) => index === 1 && Array.isArray(value) && value.length === 0), !failure.keeps);
            const message = setters.filter(({ index }) => index === 3).map(({ value }) => value).pop();
            assert.ok(message && !message.includes('synthetic-secret'));
        } finally { global.fetch = prior; console.error = originalError; }
    });
}

test('EPM all-projects load records one observation with the project list time and each project rollup time', async () => {
    const { useEpmViewData } = loadAutomaticEpmOwner(), prior = global.fetch, posted = [];
    const projects = [{ id: 'synthetic-a', name: 'Synthetic A', tabBucket: 'active', label: 'synthetic_a' },
        { id: 'synthetic-b', name: 'Synthetic B', tabBucket: 'active', label: '' }];
    global.fetch = async (url, init = {}) => {
        const path = String(url);
        if (path.includes('/api/auth/csrf')) return new Response(JSON.stringify({ csrfToken: 'synthetic' }));
        if (path.includes('/api/performance/loads')) { posted.push(JSON.parse(init.body)); return new Response('{}', { status: 201 }); }
        if (path.includes('/rollup/all')) return new Response(JSON.stringify({ projects: projects.map(project => ({ project, rollup: {} })), duplicates: {}, projectTimings: { 'synthetic-a': 800 } }));
        return new Response(JSON.stringify({ projects, cacheHit: false }));
    };
    try {
        const owner = useEpmViewData({ backendUrl: 'http://synthetic', selectedView: 'epm', epmConfigLoaded: true, hasSavedEpmScope: true, selectedSprint: 'synthetic-sprint', epmProjectSearch: '', epmProjectSort: 'name', searchQuery: '', performanceGate: { enabled: true, ready: Promise.resolve() } });
        await owner.refreshEpmView();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(posted.length, 1);
        const [sample] = posted;
        assert.deepEqual([sample.surface, sample.groupId, sample.scopeType, sample.sprintId, sample.outcome], ['epm', 'epm', 'active', 'synthetic-sprint', 'success']);
        assert.ok(Number.isFinite(sample.indexMs) && sample.indexMs <= sample.durationMs);
        assert.deepEqual(sample.lanes.map(lane => [lane.project, lane.name]), [['synthetic-a', 'Synthetic A']]);
    } finally { global.fetch = prior; }
});

test('EPM project name, update text and avatar use the app font, not a bespoke sans stack', () => {
    const boardCss = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'styles', 'epm', 'project-board.css'), 'utf8');
    assert.ok(!boardCss.includes('-apple-system'), 'Expected EPM project-board.css to drop the system sans stack used nowhere else in the app');
    const ruleBody = (selector) => {
        const start = boardCss.indexOf(`${selector} {`);
        assert.ok(start >= 0, `Expected ${selector} rule`);
        return boardCss.slice(start, boardCss.indexOf('}', start));
    };
    for (const selector of ['.epm-project-board-name', '.epm-project-board-update', '.epm-project-board-owner-avatar']) {
        assert.ok(!/font-family:\s*(?!inherit)\S/.test(ruleBody(selector)), `Expected ${selector} not to set a font-family other than inherit`);
    }
    assert.match(ruleBody('.epm-project-board-name'), /font-size:\s*1\.1rem;[\s\S]*font-weight:\s*600;/, 'Expected the project name to match the ENG epic name size and weight');
    assert.match(ruleBody('.epm-project-board-update'), /font-size:\s*1rem;/, 'Expected the update text to be 1rem');
});
