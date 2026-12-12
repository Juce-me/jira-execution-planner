const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const load = () => import('../frontend/src/myTeam/rememberedTeam.js');
const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function memoryStorage(initial = {}) {
    const data = new Map(Object.entries(initial));
    return {
        getItem: (key) => (data.has(key) ? data.get(key) : null),
        setItem: (key, value) => { data.set(key, String(value)); },
        removeItem: (key) => { data.delete(key); },
        data,
    };
}

test('the remembered Team has its own storage key and shape, never the UI preferences key', async () => {
    const { MY_TEAM_STORAGE_KEY, rememberExplicitTeamPick } = await load();
    assert.equal(MY_TEAM_STORAGE_KEY, 'jira_dashboard_my_team_v1');
    const storage = memoryStorage();
    rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-2' }, storage);
    assert.deepEqual([...storage.data.keys()], ['jira_dashboard_my_team_v1']);
    assert.deepEqual(JSON.parse(storage.data.get('jira_dashboard_my_team_v1')), { v: 1, teams: { 'w-1|g-1': 't-2' } });
});

test('the remembered Team is namespaced per workspace and Department group', async () => {
    const { rememberExplicitTeamPick, readRememberedTeam } = await load();
    const storage = memoryStorage();
    rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-1' }, storage);
    rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-2', teamId: 't-9' }, storage);
    rememberExplicitTeamPick({ workspaceId: 'w-2', groupId: 'g-1', teamId: 't-5' }, storage);
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1', 't-5'] }, storage), 't-1');
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-2', teamIds: ['t-9'] }, storage), 't-9');
    assert.equal(readRememberedTeam({ workspaceId: 'w-2', groupId: 'g-1', teamIds: ['t-1', 't-5'] }, storage), 't-5');
});

test('a read is validated against the Department Teams: a Team that left is ignored and kept until the next explicit pick', async () => {
    const { rememberExplicitTeamPick, readRememberedTeam } = await load();
    const storage = memoryStorage();
    rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-gone' }, storage);
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1'] }, storage), null);
    assert.match(storage.data.get('jira_dashboard_my_team_v1'), /t-gone/, 'no eager deletion');
    rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-1' }, storage);
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1'] }, storage), 't-1');
});

test('storage failures and malformed entries read as nothing and never throw', async () => {
    const { rememberExplicitTeamPick, readRememberedTeam } = await load();
    const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
    assert.doesNotThrow(() => rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-1' }, broken));
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1'] }, broken), null);
    for (const raw of ['not json', '{"v":2,"teams":{"w-1|g-1":"t-1"}}', '{"v":1,"teams":[]}', '{"v":1,"teams":{"w-1|g-1":7}}']) {
        assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1'] }, memoryStorage({ jira_dashboard_my_team_v1: raw })), null, raw);
    }
    const storage = memoryStorage({ jira_dashboard_my_team_v1: 'not json' });
    rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-1' }, storage);
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1'] }, storage), 't-1', 'a malformed entry is replaced by the next pick');
    assert.doesNotThrow(() => rememberExplicitTeamPick({ workspaceId: '', groupId: 'g-1', teamId: 't-1' }, storage), 'no workspace writes nothing');
    assert.equal(readRememberedTeam({ workspaceId: '', groupId: 'g-1', teamIds: ['t-1'] }, storage), null);
});

test('the store keeps at most 200 entries, dropping the least recently picked', async () => {
    const { rememberExplicitTeamPick, readRememberedTeam } = await load();
    const storage = memoryStorage();
    for (let index = 0; index < 201; index += 1) rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: `g-${index}`, teamId: 't-1' }, storage);
    const stored = JSON.parse(storage.data.get('jira_dashboard_my_team_v1'));
    assert.equal(Object.keys(stored.teams).length, 200);
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-0', teamIds: ['t-1'] }, storage), null);
    assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-200', teamIds: ['t-1'] }, storage), 't-1');
});

test('a pick survives a full run of the App preference effect (saveUiPrefs writes a fresh object of known keys)', async () => {
    const { rememberExplicitTeamPick, readRememberedTeam } = await load();
    const storage = memoryStorage();
    const previousWindow = global.window;
    global.window = { localStorage: storage };
    try {
        rememberExplicitTeamPick({ workspaceId: 'w-1', groupId: 'g-1', teamId: 't-1' });
        const { saveUiPrefs, loadUiPrefs } = await import('../frontend/src/dashboardRuntime.js');
        saveUiPrefs({ selectedView: 'eng', showPlanning: false, showStats: false, showBoard: false, showMyTeam: false });
        assert.equal(readRememberedTeam({ workspaceId: 'w-1', groupId: 'g-1', teamIds: ['t-1'] }), 't-1');
        assert.equal(Object.hasOwn(loadUiPrefs(), 'teams'), false, 'the UI preferences never carry the My Team entry');
    } finally {
        global.window = previousWindow;
    }
});

test('the App preference effect region of dashboard.jsx never names the My Team key or module, and only the module writes it', () => {
    const dashboard = read('frontend/src/dashboard.jsx');
    const start = dashboard.indexOf('saveUiPrefs({\n');
    const end = dashboard.indexOf(']);', start);
    assert.ok(start > 0 && end > start, 'the saveUiPrefs effect is found');
    const region = dashboard.slice(start, end);
    assert.doesNotMatch(region, /jira_dashboard_my_team_v1|rememberedTeam|rememberExplicitTeamPick/);
    assert.doesNotMatch(dashboard, /jira_dashboard_my_team_v1/);
    // 2b: the only caller is the explicit picker change (`onPick` in the shell controller), never an arrival or a default.
    const sources = [];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(js|jsx|mjs)$/.test(entry.name)) sources.push(full);
    });
    walk(path.join(root, 'frontend/src'));
    const writers = sources.filter((file) => fs.readFileSync(file, 'utf8').includes('rememberExplicitTeamPick')).map((file) => path.relative(root, file));
    assert.deepEqual(writers, ['frontend/src/myTeam/rememberedTeam.js', 'frontend/src/myTeam/useMyTeamShell.js']);
    const shell = read('frontend/src/myTeam/useMyTeamShell.js');
    assert.equal(shell.match(/rememberExplicitTeamPick\(/g).length, 1, 'one call site');
    const onPick = shell.slice(shell.indexOf('const onPick = React.useCallback('), shell.indexOf('}, [', shell.indexOf('const onPick = React.useCallback(')));
    assert.match(onPick, /selectTeam\(id, 'pick'\);\n\s+rememberExplicitTeamPick\(\{ workspaceId, groupId, teamId: id \}\);/, 'written only by the explicit pick');
});
