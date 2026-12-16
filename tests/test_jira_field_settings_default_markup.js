const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Pin the flat settings renderer with contextual help. Quarterly opt-in props are deliberately
// absent: fixture assertions must not substitute for this production compatibility guard.
const code = esbuild.buildSync({
    entryPoints: [path.join(__dirname, '../frontend/src/settings/JiraFieldSettings.jsx')],
    bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react', 'react-dom'],
}).outputFiles[0].text;
const loaded = { exports: {} };
new Function('module', 'exports', 'require', code)(loaded, loaded.exports, require);
const JiraFieldSettings = loaded.exports.default;
const props = {
    showTechnicalFieldIds: false,
    sprintFieldIdDraft: 'customfield_19001', sprintFieldNameDraft: 'Sprint',
    boardIdDraft: '7001', boardNameDraft: 'Planning Board',
    selectedProjectsDraft: [{ key: 'ALPHA', type: 'product' }, { key: 'BETA', type: 'tech' }],
    resolveProjectName: key => ({ ALPHA: 'Alpha', BETA: 'Beta' }[key] || key),
    issueTypesDraft: ['Story'], mappingHoverKey: null,
    parentNameFieldIdDraft: 'customfield_19002', parentNameFieldNameDraft: 'Epic Name',
    storyPointsFieldIdDraft: 'customfield_19003', storyPointsFieldNameDraft: 'Story Points',
    teamFieldIdDraft: 'customfield_19004', teamFieldNameDraft: 'Team',
    deliveryOwnerFieldIdDraft: 'customfield_19005', deliveryOwnerFieldNameDraft: 'Delivery Owner',
    projectSearchQuery: '', issueTypeSearchQuery: '', sprintFieldSearchQuery: '',
    parentNameFieldSearchQuery: '', storyPointsFieldSearchQuery: '', teamFieldSearchQuery: '',
    deliveryOwnerFieldSearchQuery: '', boardSearchQuery: '',
    jiraFields: [], jiraProjects: [],
    projectSearchResults: [], issueTypeSearchResults: [], boardSearchResults: [],
};
const baseline = {
    source: '6c264448330a54557057e9847580cc6f9d40675b500f0212567c5dfd1b34cc76',
    scope: 'fc7f1e33fc6df752d85913de5bebda8a852e3904f7d9e7a9a931fcfd5db833b0',
    mapping: '3b23aa6107be720475f1b56c168eb009db0f7f46fc385ce9c4ff3bb3b0dd27dd',
};

for (const tab of ['source', 'scope', 'mapping']) {
    test(`JiraFieldSettings ${tab} default markup stays byte-identical with quarterly props omitted`, () => {
        const html = renderToStaticMarkup(React.createElement(JiraFieldSettings, { ...props, groupManageTab: tab }));
        assert.ok(html.length > 500, 'render the actual form, not an empty fragment');
        assert.equal(crypto.createHash('sha256').update(html).digest('hex'), baseline[tab],
            'Default production markup changed; review the rendered difference before updating this baseline.');
        assert.match(html, /data-settings-help="admin/);
        assert.doesNotMatch(html, /data-mapping-key=|Not found in Jira|DELIVERY/);
    });
}
