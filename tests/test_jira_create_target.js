const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const { createRuntime } = require('./react_hook_harness');

// The Jira create-target cache (#311 Task 5d-1): keyed by site + configuration boundary and project key, a failed lookup is
// not kept for the page session, and an opt-in per-caller cap of 8 distinct projects. Synthetic project keys and ids only.
const entry = path.resolve(__dirname, '../frontend/src/eng/jiraCreateTarget.js');
const settle = () => new Promise(resolve => setImmediate(resolve));
const flush = async (ticks = 6) => { for (let i = 0; i < ticks; i += 1) await settle(); };

function loadModule({ projects = {}, issueTypes = [{ name: 'Epic', id: '10002', subtask: false }], failProjects = new Set(), failTypes = false, components = {} } = {}) {
    const calls = { projects: [], types: 0, components: [] };
    const response = (ok, body) => ({ ok, json: async () => body });
    const api = {
        '../api/jiraCatalogApi.js': {
            searchComponents: async (_url, args) => {
                calls.components.push(args);
                return response(true, { components: Object.entries(components).filter(([name]) => name.toLowerCase().includes(args.query.toLowerCase())).map(([name, id]) => ({ name, id })) });
            },
            searchProjects: async (_url, { query }) => {
                calls.projects.push(query);
                if (failProjects.has(query)) return response(false, {});
                return response(true, { projects: projects[query] ? [{ key: query, id: projects[query] }] : [] });
            },
        },
        '../api/configApi.js': {
            fetchAvailableIssueTypes: async () => { calls.types += 1; return failTypes ? response(false, {}) : response(true, { issueTypes }); },
        },
        '../api/backendUrl.js': { resolveBackendUrl: () => 'https://backend.example.invalid' },
    };
    const runtime = createRuntime();
    const code = esbuild.buildSync({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['react', ...Object.keys(api)] }).outputFiles[0].text;
    const module = { exports: {} };
    global.window = global.window || {};
    new Function('module', 'exports', 'require', code)(module, module.exports, name => (name === 'react' ? runtime.react : api[name]));
    const mod = module.exports;
    const render = (...args) => { runtime.begin(); const result = mod.useJiraCreateTargets(...args); runtime.commit(); return result; };
    return { mod, calls, render, setFail: (key, fail) => (fail ? failProjects.add(key) : failProjects.delete(key)), setFailTypes: (fail) => { failTypes = fail; } };
}

test('create targets are keyed by site and configuration boundary, not by project key alone', async () => {
    const env = loadModule({ projects: { DEMO: '10001' } });
    const siteA = env.mod.jiraCreateTargetBoundary({ jiraUrl: 'https://a.example.invalid', configurationId: 'c-1', configurationRevision: 1 });
    const siteB = env.mod.jiraCreateTargetBoundary({ jiraUrl: 'https://b.example.invalid', configurationId: 'c-1', configurationRevision: 1 });
    const revised = env.mod.jiraCreateTargetBoundary({ jiraUrl: 'https://a.example.invalid', configurationId: 'c-1', configurationRevision: 2 });
    assert.equal(new Set([siteA, siteB, revised]).size, 3);
    env.render(['DEMO'], 'Epic', null, { boundary: siteA });
    await flush();
    assert.deepEqual(env.render(['DEMO'], 'Epic', null, { boundary: siteA })('DEMO'), { projectId: '10001', issueTypeId: '10002' });
    assert.equal(env.render(['DEMO'], 'Epic', null, { boundary: siteB })('demo'), null, 'another site never reuses the cached id');
    await flush();
    assert.deepEqual(env.render(['DEMO'], 'Epic', null, { boundary: siteB })('DEMO'), { projectId: '10001', issueTypeId: '10002' });
    env.render(['DEMO'], 'Epic', null, { boundary: revised });
    await flush();
    assert.deepEqual(env.calls.projects, ['DEMO', 'DEMO', 'DEMO'], 'one project lookup per boundary');
    assert.equal(env.calls.types, 3, 'one issue-types lookup per boundary');
    env.render(['DEMO'], 'Epic', null, { boundary: siteA });
    await flush();
    assert.equal(env.calls.projects.length, 3, 'returning to a boundary reuses its settled entry');
});

test('a failed lookup is not cached for the page session; a project that does not exist is', async () => {
    const env = loadModule({ projects: { DEMO: '10001' }, failProjects: new Set(['DEMO']), failTypes: true });
    env.render(['DEMO', 'NONE'], 'Epic');
    await flush();
    assert.equal(env.render(['DEMO', 'NONE'], 'Epic')('DEMO'), null, 'failed: no link');
    assert.deepEqual(env.calls.projects.sort(), ['DEMO', 'NONE']);
    env.setFail('DEMO', false);
    env.setFailTypes(false);
    env.render(['DEMO'], 'Epic');   // the next ask (a row change or remount) retries the failure, once
    await flush();
    assert.deepEqual(env.render(['DEMO'], 'Epic')('DEMO'), { projectId: '10001', issueTypeId: '10002' });
    assert.equal(env.calls.types, 2, 'the failed issue-types read is retried too');
    env.render(['DEMO', 'NONE'], 'Epic');
    await flush();
    assert.deepEqual(env.calls.projects.sort(), ['DEMO', 'DEMO', 'NONE'], 'a settled "not found" is kept; nothing loops');
});

test('the opt-in cap admits at most 8 distinct projects per caller and boundary across row expansion and scope switches', async () => {
    const keys = Array.from({ length: 12 }, (_, i) => `P${String(i).padStart(2, '0')}`);
    const env = loadModule({ projects: Object.fromEntries(keys.map((key, i) => [key, String(20000 + i)])) });
    env.render(keys.slice(0, 5), 'Epic', null, { maxProjects: 8 });
    await flush();
    env.render(keys.slice(5, 12), 'Epic', null, { maxProjects: 8 });   // a scope switch or expansion with 7 new projects
    await flush();
    const targetFor = env.render(keys, 'Epic', null, { maxProjects: 8 });
    assert.equal(new Set(env.calls.projects).size, 8);
    assert.deepEqual(keys.map(key => Boolean(targetFor(key))), [...Array(8).fill(true), ...Array(4).fill(false)], 'beyond the cap: no link (Open Initiative)');
    const capped = env.mod.capProjectKeys(new Set(['B']), ['D', 'A', 'C', 'B'], 3);
    assert.deepEqual([...capped], ['B', 'D', 'A'], 'earlier admissions stay; new keys are admitted in row order');
});

test('without the opt-in cap the Planning caller is unchanged: every on-screen project is looked up', async () => {
    const keys = Array.from({ length: 10 }, (_, i) => `Q${i}`);
    const env = loadModule({ projects: Object.fromEntries(keys.map((key, i) => [key, String(30000 + i)])) });
    env.render(keys, 'Epic', '10002');
    await flush();
    assert.equal(env.calls.projects.length, 10);
    assert.equal(env.calls.types, 0, 'a saved numeric issue type id skips the issue-types read');
    assert.deepEqual(env.render(keys, 'Epic', '10002')('Q9'), { projectId: '30009', issueTypeId: '10002' });
});

test('capProjectKeys admits new keys in on-screen (row) order, not alphabetically', async () => {
    const env = loadModule();
    assert.deepEqual([...env.mod.capProjectKeys(new Set(), ['Z', 'B', 'Z', 'A', 'C'], 3)], ['Z', 'B', 'A']);
    assert.deepEqual([...env.mod.capProjectKeys(new Set(['C']), ['Y', 'C', 'X'], 2)], ['C', 'Y'], 'earlier admissions stay first');
    const keys = ['K9', 'K1', 'K8', 'K2', 'K7', 'K3', 'K6', 'K4', 'K5', 'K0'];
    const env2 = loadModule({ projects: Object.fromEntries(keys.map((key, i) => [key, String(40000 + i)])) });
    env2.render(keys, 'Epic', null, { maxProjects: 8 });
    await flush();
    const targetFor = env2.render(keys, 'Epic', null, { maxProjects: 8 });
    assert.deepEqual(keys.map(key => Boolean(targetFor(key))), [...Array(8).fill(true), false, false], 'the first eight rows get links');
});

test('the Department component names resolve to ids once per boundary; an unknown name is left out and the link never waits for it', async () => {
    const env = loadModule({ projects: { DEMO: '10001' }, components: { 'Team Comp': '50772', 'Team Comp Extra': '50999' } });
    const boundary = env.mod.jiraCreateTargetBoundary({ jiraUrl: 'https://a.example.invalid', configurationId: 'delivery', configurationRevision: 7 });
    const options = { boundary, components: { names: ['team comp', 'Missing Comp'], configurationId: 'delivery', configurationRevision: 7, quarter: '2027Q1' } };
    env.render(['DEMO'], 'Epic', null, options);
    await flush();
    assert.deepEqual(env.render(['DEMO'], 'Epic', null, options)('DEMO'), { projectId: '10001', issueTypeId: '10002', componentIds: ['50772'] }, 'exact name, case-insensitive; the partial "Extra" match is ignored');
    assert.deepEqual(env.calls.components.map(call => [call.query, call.configurationId, call.quarter]), [['team comp', 'delivery', '2027Q1'], ['Missing Comp', 'delivery', '2027Q1']]);
    env.render(['DEMO'], 'Epic', null, options);
    await flush();
    assert.equal(env.calls.components.length, 2, 'one lookup per name and boundary');
    assert.deepEqual(env.render(['DEMO'], 'Epic', null, { boundary })('DEMO'), { projectId: '10001', issueTypeId: '10002' }, 'a caller without components gets the plain target');
});
