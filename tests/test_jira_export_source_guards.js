const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');

const componentSource = fs.readFileSync('frontend/src/components/JiraExportButton.jsx', 'utf8');
const dashboardSource = fs.readFileSync('frontend/src/dashboard.jsx', 'utf8');
const epmViewSource = fs.readFileSync('frontend/src/epm/EpmView.jsx', 'utf8');
const epmRollupPanelSource = fs.readFileSync('frontend/src/epm/EpmRollupPanel.jsx', 'utf8');

test('Jira export control is an icon menu instead of a split text button', () => {
    assert.ok(componentSource.includes('variant="secondary compact"'), 'Expected the shared compact secondary variant');
    assert.ok(componentSource.includes('className="header-icon-button jira-export-icon-button"'), 'Expected the shared header icon-button geometry');
    assert.ok(componentSource.includes('aria-label="Open Jira issue menu"'), 'Expected accessible icon button label');
    // The export kinds stay tokens; the copy names the parent and child levels ("Open epics"/"Open stories" in Legacy).
    assert.ok(componentSource.includes("renderMenuItem('epics', `Open ${parentWords}`"), 'Expected menu action for the parent level');
    assert.ok(componentSource.includes("renderMenuItem('stories', `Open ${childWords}`"), 'Expected menu action for the child level');
    assert.ok(!componentSource.includes('jira-export-primary'), 'Did not expect split primary text button');
    assert.ok(!componentSource.includes('jira-export-caret'), 'Did not expect split caret button');
    assert.ok(!componentSource.includes('Open in Jira'), 'Did not expect visible text inside the trigger');
});

test('optional Board work-item export replaces Stories without changing legacy defaults', () => {
    assert.match(componentSource, /workItemKeys/);
    assert.match(componentSource, /workItemLabels/);
    assert.match(componentSource, /issueKind:\s*issueKind === 'epics' \? 'epic' : issueKind === 'work_items' \? 'mixed' : 'story'/);
    assert.match(componentSource, /renderMenuItem\(\s*'work_items', resolvedWorkItemLabels\.label/);
    assert.match(componentSource, /hasWorkItemExport[\s\S]*?renderMenuItem\('stories', `Open \$\{childWords\}`/);
});

test('Jira export control is mounted once in the shared dashboard header', () => {
    assert.equal((dashboardSource.match(/<JiraExportButton/g) || []).length, 1);
    assert.ok(dashboardSource.includes('activeJiraExportEpicKeys'), 'Expected shared header export epic keys');
    assert.ok(dashboardSource.includes('activeJiraExportStoryKeys'), 'Expected shared header export story keys');
    assert.ok(dashboardSource.includes('className="jira-export-header"'), 'Expected header placement');
    assert.ok(!dashboardSource.includes('jira-export-planning'), 'Did not expect planning-specific export placement');
    assert.ok(!dashboardSource.includes('jira-export-scenario'), 'Did not expect scenario-specific export placement');
    assert.ok(!dashboardSource.includes('jira-export-epm'), 'Did not expect EPM-specific export placement');
    assert.ok(!dashboardSource.includes('jiraExportButton='), 'Did not expect EPM-only export prop wiring');
    assert.ok(!epmViewSource.includes('jiraExportButton'), 'Did not expect EPM view to own export placement');
    assert.ok(!epmRollupPanelSource.includes('jiraExportButton'), 'Did not expect EPM rollup panel to own export placement');
});

test('Lead Times links closed-mode charts and Created lineage rows through the listed keys and keeps the Created JQL builder', () => {
    const charts = fs.readFileSync('frontend/src/cohort/LeadTimesEpicCharts.jsx', 'utf8');
    assert.match(charts, /buildJiraClosedEpicsSearchUrl\(\s*jiraUrl,\s*cohortCompletedBars\.map/);
    // Created keeps the created-date JQL builder; only collapsed lineage rows on display switch it to the listed keys.
    assert.match(charts, /cohortMode === 'created'\s*\?\s*createdSearchUrl\(/);
    assert.match(charts, /lineageSourceKeys\)\)\s*\?\s*buildJiraClosedEpicsSearchUrl\(jiraUrl, rows\.map\(item => item\.key\)\)\s*:\s*buildCohortSearchUrl\(/);
    assert.match(charts, /cohortCompletedBars\.length > DEFAULT_MAX_JQL_KEYS/);
    assert.match(charts, /<div className="stats-note">/);
});
