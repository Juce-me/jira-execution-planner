const test = require('node:test');
const assert = require('node:assert/strict');
const link = () => import('../frontend/src/eng/jiraCreateLink.js');
const base = {
    jiraUrl: 'https://jira.example.invalid/', projectId: '10001', issueTypeId: '10002',
    parent: { key: 'DEMO-10', id: '555', summary: 'Parent summary & more' },
    team: { id: 'team-uuid-1', name: 'Team Alpha' }, sprint: { id: '42', name: '2027Q1 Sprint' },
    names: { parent: 'Initiative', child: 'Epic' },
};
const parse = url => new URL(url);

test('the create link carries the verified prefill params on the classic create screen', async () => {
    const { buildJiraCreateEpicUrl, JIRA_CREATE_FIELDS } = await link();
    const url = parse(buildJiraCreateEpicUrl(base));
    assert.equal(url.origin, 'https://jira.example.invalid');
    assert.equal(url.pathname, '/secure/CreateIssueDetails!init.jspa');
    const params = Object.fromEntries(url.searchParams);
    assert.deepEqual(params, {
        pid: '10001', issuetype: '10002',
        summary: '[A] Parent summary & more', [JIRA_CREATE_FIELDS.epicName]: '[A] Parent summary & more',
        description: 'Part of DEMO-10: Parent summary & more\nTeam: Team Alpha\nSprint: 2027Q1 Sprint\nCreated from Planning: this Initiative has no Epic for this Team in this Sprint.',
        [JIRA_CREATE_FIELDS.team]: 'team-uuid-1', [JIRA_CREATE_FIELDS.sprint]: '42',
        parent: 'DEMO-10',
    });
    assert.deepEqual([JIRA_CREATE_FIELDS.epicName, JIRA_CREATE_FIELDS.team, JIRA_CREATE_FIELDS.sprint], ['customfield_10608', 'customfield_30101', 'customfield_10101']);
    assert.equal(url.searchParams.has('labels'), false);
    assert.match(url.search, /summary=%5BA%5D\+Parent\+summary\+%26\+more/);   // encoded, so '&' cannot split a param
});

test('the create link is empty without the site, project id or issue type id', async () => {
    const { buildJiraCreateEpicUrl } = await link();
    for (const missing of ['jiraUrl', 'projectId', 'issueTypeId']) assert.equal(buildJiraCreateEpicUrl({ ...base, [missing]: '' }), '', missing);
    assert.equal(buildJiraCreateEpicUrl(), '');
});

test('params without a value are left out; parent takes the key, else the id', async () => {
    const { buildJiraCreateEpicUrl, JIRA_CREATE_FIELDS } = await link();
    const noParentId = Object.fromEntries(parse(buildJiraCreateEpicUrl({ ...base, parent: { key: 'DEMO-10', summary: 'S' } })).searchParams);
    assert.equal(noParentId.parent, 'DEMO-10', 'the key is enough');
    assert.equal('parentIssueId' in noParentId, false);
    const idOnly = Object.fromEntries(parse(buildJiraCreateEpicUrl({ ...base, parent: { id: '555', summary: 'S' } })).searchParams);
    assert.equal(idOnly.parent, '555', 'the id when there is no key');
    assert.match(noParentId.description, /^Part of DEMO-10: S/);   // the key stays in the description so the user can pick it
    const bare = Object.fromEntries(parse(buildJiraCreateEpicUrl({ jiraUrl: base.jiraUrl, projectId: '1', issueTypeId: '2', parent: { key: 'DEMO-1' }, sprint: { id: 'not-numeric', name: 'S' } })).searchParams);
    assert.deepEqual(Object.keys(bare).sort(), ['parent', 'description', 'issuetype', 'pid'].sort());
    assert.equal(bare.description, 'Part of DEMO-1\nSprint: S');
});

test('the summary is trimmed and bounded to 255 and the description is shortened first when the URL is long', async () => {
    const { buildJiraCreateEpicUrl, JIRA_CREATE_FIELDS } = await link();
    const long = ` ${'a'.repeat(400)} `;
    const params = Object.fromEntries(parse(buildJiraCreateEpicUrl({ ...base, parent: { ...base.parent, summary: long } })).searchParams);
    assert.equal(params.summary.length, 255);
    assert.equal(params.summary.endsWith('…'), true);
    assert.equal(params[JIRA_CREATE_FIELDS.epicName], params.summary);
    const huge = buildJiraCreateEpicUrl({ ...base, parent: { ...base.parent, summary: 'ü'.repeat(120) }, team: { id: 'team-uuid-1', name: 'T'.repeat(5000) } });
    assert.ok(huge.length <= 1800, String(huge.length));
    const kept = Object.fromEntries(parse(huge).searchParams);
    assert.equal(kept[JIRA_CREATE_FIELDS.team], 'team-uuid-1');   // ids survive; only the description shrank
    assert.equal(kept.pid, '10001');
});

test('the title starts with the Team mnemonic, not "Request:"; the Epic Name matches', async () => {
    const { buildJiraCreateEpicUrl, teamMnemonic, JIRA_CREATE_FIELDS } = await link();
    assert.deepEqual(['R&D Data Science', 'R&D BSW UI', 'AAEW', 'Distribution', 'BSW FinancialTools v-team', 'Team Alpha', ''].map(teamMnemonic), ['DS', 'BSWUI', 'AAEW', 'D', 'BSWF', 'A', '']);
    const params = Object.fromEntries(parse(buildJiraCreateEpicUrl({ ...base, team: { id: 't', name: 'R&D Data Science' }, parent: { ...base.parent, summary: 'Request: Biglists management in UI' } })).searchParams);
    assert.equal(params.summary, '[DS] Biglists management in UI');
    assert.equal(params[JIRA_CREATE_FIELDS.epicName], '[DS] Biglists management in UI');
    const again = Object.fromEntries(parse(buildJiraCreateEpicUrl({ ...base, team: { id: 't', name: 'R&D Data Science' }, parent: { ...base.parent, summary: '[DS] Already titled' } })).searchParams);
    assert.equal(again.summary, '[DS] Already titled', 'no double prefix');
    const noTeam = Object.fromEntries(parse(buildJiraCreateEpicUrl({ ...base, team: null })).searchParams);
    assert.equal(noTeam.summary, 'Parent summary & more', 'no Team name, no prefix');
});

test('the reporter and the Department component ids are sent when known and never when empty or not numeric', async () => {
    const { buildJiraCreateEpicUrl } = await link();
    const url = parse(buildJiraCreateEpicUrl({ ...base, reporterAccountId: 'acc-viewer', componentIds: ['50772', '', 'x', '50773'] }));
    assert.equal(url.searchParams.get('reporter'), 'acc-viewer');
    assert.deepEqual(url.searchParams.getAll('components'), ['50772', '50773']);
    const plain = parse(buildJiraCreateEpicUrl(base));
    assert.equal(plain.searchParams.has('reporter'), false);
    assert.equal(plain.searchParams.has('components'), false);
});

test('Planning creates an Epic with its own parent priority and first matching Department component', async () => {
    const { buildJiraCreateEpicUrl, planningEpicDefaults } = await link();
    const parent = { priority: { id: '32', name: 'High' }, components: ['Platform', 'Growth', 'Other'],
        componentIdsByName: { Platform: '100', Growth: '101', Other: '102' } };
    const defaults = planningEpicDefaults(parent, ['Grow', 'growth ', 'Platform']);
    const params = parse(buildJiraCreateEpicUrl({ ...base, ...defaults })).searchParams;
    assert.equal(params.get('priority'), '32');
    assert.deepEqual(params.getAll('components'), ['101']);
    const missing = parse(buildJiraCreateEpicUrl({ ...base, ...planningEpicDefaults({ ...parent, priority: { id: 'abc' }, components: [] }, ['Growth']) })).searchParams;
    assert.equal(missing.has('priority'), false);
    assert.equal(missing.has('components'), false);
});
