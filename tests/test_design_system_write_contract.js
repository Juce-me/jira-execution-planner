const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const registryDocument = fs.readFileSync(path.join(root, 'docs/design-system.md'), 'utf8');
const blocks = [...registryDocument.matchAll(/```json\s*\n([\s\S]*?)\n```/g)];
assert.equal(blocks.length, 1, 'The design map has exactly one JSON registry');
const registry = JSON.parse(blocks[0][1]);
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const normalizedSources = new Map();
const normalize = source => {
    if (!normalizedSources.has(source)) {
        const stripped = esbuild.transformSync(source, { loader: 'jsx', target: 'esnext', legalComments: 'none', minifyWhitespace: true }).code;
        normalizedSources.set(source, esbuild.transformSync(stripped, { loader: 'js', target: 'esnext', legalComments: 'none' }).code);
    }
    return normalizedSources.get(source);
};
const compact = source => source.replace(/\s+/g, '').replace(/,}/g, '}');
const filesUnder = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true }).flatMap(entry => {
    const file = `${directory}/${entry.name}`;
    return entry.isDirectory() ? filesUnder(file) : /\.(js|jsx|mjs)$/.test(file) ? [file] : [];
});

// esbuild removes comments and parses JSX first. Balance strings and nested braces in its
// output rather than truncating at a nested JSX prop or a callback body.
function balanced(source, start, open = '{', close = '}') {
    let depth = 0;
    let quote = '';
    for (let index = start; index < source.length; index += 1) {
        const char = source[index];
        if (quote) {
            if (char === '\\') index += 1;
            else if (char === quote) quote = '';
            continue;
        }
        if (['"', "'", '`'].includes(char)) { quote = char; continue; }
        if (char === open) depth += 1;
        if (char === close && --depth === 0) return source.slice(start, index + 1);
    }
    throw new Error('Unbalanced contract source');
}

function elementProps(source, symbol) {
    const code = normalize(source);
    const expression = new RegExp(`(?:React\\.)?createElement\\(\\s*${symbol},\\s*`, 'g');
    return [...code.matchAll(expression)].map(match => {
        const start = match.index + match[0].length;
        assert.equal(code[start], '{', `${symbol} props must be explicit, not a variable/spread-only adapter`);
        return balanced(code, start);
    });
}

function moduleTarget(file, relative) {
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), relative));
    const candidates = [target, ...['.js', '.jsx', '.mjs', '/index.js', '/index.jsx', '/index.mjs'].map(extension => target + extension)];
    const registered = [...registry.apiEffects, ...registry.hooks, ...registry.components, registry.statusPill];
    return candidates.find(candidate => registered.some(entry => entry.path === candidate)) || target;
}

function directWriterReferencePolicy(code, symbol) {
    const references = [...code.matchAll(new RegExp(`\\b${symbol}\\b`, 'g'))];
    assert.equal(references.length, 1, `${symbol}: exactly one registered writer reference; alias/repeated dispatch forbidden`);
    const reference = references[0];
    assert.match(code.slice(reference.index + symbol.length), /^\s*\(/, `${symbol}: writer must be dispatched directly, never aliased`);
    assert.doesNotMatch(code.slice(0, reference.index), /\.\s*$/, `${symbol}: registered direct dispatch only`);
}

function writerReferencePolicy(file, source) {
    let code = normalize(source).replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, '');
    for (const entry of registry.apiEffects.filter(entry => entry.effect === 'jira-write' && entry.owners.includes(file))) {
        if (entry.symbol === registry.editors.api) {
            const seam = 'const updateField = options.updateField || updateIssueField;';
            assert.equal(code.split(seam).length - 1, 1, 'Controller retains its one documented test seam');
            code = code.replace(seam, '');
            assert.doesNotMatch(code, /\bupdateIssueField\b/, 'Field API references are confined to the documented controller seam');
            directWriterReferencePolicy(code, 'updateField');
        } else directWriterReferencePolicy(code, entry.symbol);
    }
}

function importPolicy(file, source) {
    const code = normalize(source);
    const classifiedPaths = new Set(registry.apiEffects.map(entry => entry.path));
    const importedPresentations = new Set();
    const importedHooks = new Set();
    for (const match of code.matchAll(/(?:import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g)) {
        const target = moduleTarget(file, match[2]);
        if (registry.components.some(entry => entry.path === target) || target === registry.statusPill.path) {
            assert.doesNotMatch(match[1], /\bas\b|\*/, `${file}: presentational alias/namespace bypass`);
            const symbol = registry.components.find(entry => entry.path === target)?.symbol || registry.statusPill.symbol;
            assert.equal(match[1].trim(), symbol, `${file}: presentational alias bypass; imports retain canonical symbols`);
            importedPresentations.add(symbol);
        }
    }
    for (const match of code.matchAll(/(?:import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g)) {
        const [, specifiers, relative] = match;
        const target = moduleTarget(file, relative);
        if (!classifiedPaths.has(target) && !registry.hooks.some(hook => hook.path === target)) continue;
        assert.ok(!specifiers.includes('*'), `${file}: namespace/re-export bypass for ${target}`);
        assert.match(specifiers.trim(), /^\{[\s\S]*\}$/, `${file}: only named classified imports allowed`);
        for (const item of specifiers.replace(/[{}]/g, '').split(',').map(value => value.trim()).filter(Boolean)) {
            const [symbol, alias] = item.split(/\s+as\s+/);
            const effect = registry.apiEffects.find(entry => entry.path === target && entry.symbol === symbol);
            const hook = registry.hooks.find(entry => entry.path === target && entry.symbol === symbol);
            if (effect) {
                assert.ok(effect.owners.includes(file), `${file}: ${symbol} is owned by ${effect.owners.join(', ')}`);
                assert.ok(!alias || (effect.effect === 'read' && effect.aliases?.[file] === alias), `${file}: unregistered API alias bypass`);
            } else if (hook) {
                assert.equal(file, hook.host, `${symbol} may be imported only by its registered host`);
                assert.ok(!alias, `${symbol}: hook alias bypass`);
                importedHooks.add(symbol);
            } else {
                // A helper export does not confer permission to import the writer module elsewhere.
                assert.ok(registry.hooks.some(entry => entry.path === target && entry.host === file), `${file}: unregistered import ${symbol}`);
            }
        }
        assert.ok(match[0].trim().startsWith('import'), `${file}: re-export bypass`);
    }
    const localCode = code.replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, '');
    for (const symbol of importedHooks) directWriterReferencePolicy(localCode, symbol);
    for (const symbol of importedPresentations) {
        // JSX has already become canonical createElement calls. Every other reference
        // can transfer the component to an alias and hide its props from the site guards.
        const withoutElements = localCode.replace(new RegExp(`(?:React\\.)?createElement\\(\\s*${symbol},\\s*`, 'g'), 'registeredElement(');
        assert.doesNotMatch(withoutElements, new RegExp(`\\b${symbol}\\b`), `${file}: ${symbol} local alias/reference bypass; registered JSX only`);
    }
    assert.doesNotMatch(code, /(?:import\s*\(|require\s*\()[^;\n]*(?:jiraIssueApi|capacityApi|useEng(?:StatusTransitions|PriorityTransitions|ProjectTrackTransitions|IssueFieldEdits))/, `${file}: dynamic import bypass`);
    if (file !== 'frontend/src/components/lazyViewLoaders.js') assert.doesNotMatch(code, /(?:import|require)\s*\(\s*(?!["'])/, `${file}: nonliteral dynamic import bypass`);
    assert.doesNotMatch(code, /(?:import|require)\s*\(\s*["'][^"']*["']\s*\+/, `${file}: computed dynamic import bypass`);
    for (const match of code.matchAll(/(?:import|require)\s*\(\s*["']([^"']+)["']/g)) {
        const target = moduleTarget(file, match[1]);
        assert.ok(![...registry.apiEffects, ...registry.hooks, ...registry.components, registry.statusPill].some(entry => entry.path === target), `${file}: registered module dynamic import bypass`);
    }
    if (file !== 'frontend/src/eng/useEngIssueFieldEdits.js') {
        assert.doesNotMatch(code, /\bupdateField\b|["']updateField["']|createEngIssueFieldEditController/, `${file}: production writer injection is forbidden`);
        for (const match of code.matchAll(/\buseEngIssueFieldEdits\s*\(/g)) {
            const start = match.index + match[0].length;
            const args = code.slice(start).trimStart();
            assert.equal(args[0], '{', `${file}: field hook injection options must be explicit`);
            const options = balanced(args, 0);
            assert.doesNotMatch(options, /\.\.\.|(?:^|[,{])\s*\[/, `${file}: field hook injection options cannot contain spreads/computed keys`);
        }
    }
    writerReferencePolicy(file, source);
    return code;
}

function presentationalPolicy(file, source) {
    const code = normalize(source);
    assert.doesNotMatch(code, /from\s+["'][^"']*(?:\/api\/|useEng(?:StatusTransitions|PriorityTransitions|ProjectTrackTransitions|IssueFieldEdits))/, `${file}: presentational imports`);
    assert.doesNotMatch(code, /\b(?:fetch|trackedFetch|apiFetch)\s*\(/, `${file}: presentational components cannot dispatch transport`);
}

function statusSitePolicy(file, source, site) {
    const elements = elementProps(source, 'StatusTransitionMenu');
    assert.equal(elements.length, site?.issues.length || 0, `${file}: status site count`);
    elements.forEach((props, index) => {
        assert.doesNotMatch(props, /\.\.\./, `${file}: status props cannot hide a handler or issue`);
        assert.match(props, new RegExp(`\\bonSubmit:\\s*${site.handler}\\s*[,}]`), `${file}: status handler must be bare`);
        const issueMatch = props.match(/\bissue:\s*/);
        assert.ok(issueMatch, `${file}: missing own issue prop`);
        const start = issueMatch.index + issueMatch[0].length;
        const issue = props[start] === '{' ? balanced(props, start) : props.slice(start).match(/^[\w.]+/)[0];
        assert.equal(compact(issue), compact(site.issues[index]), `${file}: wrong displayed issue binding`);
    });
}

function passivePillPolicy(file, source) {
    elementProps(source, 'StatusPill').forEach(props => {
        assert.doesNotMatch(props, /\.\.\./, `${file}: StatusPill props spread can hide a writer`);
        const handlers = [...props.matchAll(/\b(on[A-Z]\w*)\s*:/g)].map(match => match[1]);
        if (file === registry.statusPill.interactiveOwner) {
            assert.deepEqual(handlers.sort(), [...registry.statusPill.handlers].sort(), 'Interactive pill handlers are explicitly registered');
        } else {
            assert.deepEqual(handlers, [], `${file}: passive StatusPill cannot receive event handlers`);
            assert.doesNotMatch(props, /interactive:\s*true/, `${file}: passive StatusPill cannot become interactive`);
        }
    });
}

function callbackBody(source, symbol) {
    const code = normalize(source);
    const match = code.match(new RegExp(`(?:const|let) ${symbol} = (?:React\\.)?useCallback\\((?:async )?\\([^)]*\\) => \\{`));
    assert.ok(match, `${symbol} callback exists`);
    return balanced(code, match.index + match[0].length - 1);
}

function statusHandlerPolicy(source) {
    const body = callbackBody(source, registry.status.handler);
    assert.doesNotMatch(body, /\b(?:for|while)\s*\(|\.(?:map|flatMap|forEach|reduce)\s*\(|\b(?:selectedTasks|selectedStories|children|childTasks|tasks|stories)\b/, 'Status handler cannot widen an Epic into children or selection');
    const calls = [...body.matchAll(/submitStatusTransition\(([^)]*)\)/g)];
    assert.equal(calls.length, 1, 'App has one own-key path for every surface');
    // An optional trailing `options` (the Board panel's onSettled) may follow; the key stays `issue.key` alone.
    calls.forEach(call => assert.ok(['targetStatus,issue.key', 'targetStatus,issue.key,options'].includes(compact(call[1])), 'App forwards displayed issue key only'));
}

function singletonWriterPolicy(source, api, property, key) {
    const code = normalize(source);
    const match = code.match(new RegExp(`\\b${api}\\(backendUrl,\\s*\\{`));
    assert.ok(match, `${api} direct mutation exists`);
    const payload = balanced(code, match.index + match[0].length - 1);
    assert.match(payload, new RegExp(`\\b${property}:\\s*${property === 'issueKeys' ? `\\[${key}\\]` : key}\\s*[,}]`), `${api}: own-key payload only`);
    assert.doesNotMatch(payload, /\.\.\.|\.(?:map|flatMap|filter|reduce)\s*\(/, `${api}: no target iteration/spread`);
}

function apiExports(source) {
    const result = esbuild.buildSync({ stdin: { contents: source, loader: 'js', resolveDir: root }, write: false, format: 'esm', metafile: true, logLevel: 'silent' });
    return Object.values(result.metafile.outputs).flatMap(output => output.exports);
}

function mutationTargetPolicy(source, kind) {
    const hook = { status: 'useEngStatusTransitions', priority: 'useEngPriorityTransitions', track: 'useEngProjectTrackTransitions', field: 'useEngIssueFieldEdits' }[kind];
    writerReferencePolicy(`frontend/src/eng/${hook}.js`, source);
    const code = normalize(source);
    if (kind === 'field') {
        assert.match(code, /issueKey: normalizedIssueKey\(descriptor\?\.issueKey\)/, 'Editor identity comes only from its open descriptor');
        assert.equal([...code.matchAll(/\bupdateField\(/g)].length, 1, 'One controller field dispatch');
        // `editorId` can only narrow a submit (refuse when another editor is active); it never selects a target.
        const match = code.match(/const submit = async \(value, \{\s*editorId,\s*typedBase\s*\} = \{\}\) => \{/);
        assert.ok(match);
        const body = balanced(code, match.index + match[0].length - 1);
        assert.match(body, /const editor = state\.activeEditor;/);
        assert.match(body, /editorId !== void 0 && editor\?\.id !== editorId\) return null;|editorId !== undefined && editor\?\.id !== editorId\) return null;/, 'editorId only refuses a mismatched editor');
        assert.doesNotMatch(body, /editor\.issueKey\s*=|\b(?:for|while)\s*\(|\.(?:map|flatMap|forEach|reduce)\s*\(/, 'Field target cannot widen or repeat dispatch');
        return;
    }
    const definitions = {
        status: ['submitStatusTransition', 'transitionIssues', 'explicitTargetKey'],
        priority: ['submitPriorityChange', 'updateIssuePriorities', 'issueKey'],
        track: ['submitProjectTrackChange', 'updateIssueProjectTrack', 'epicKey'],
    };
    const [handler, api, input] = definitions[kind];
    const body = callbackBody(source, handler);
    assert.equal([...body.matchAll(new RegExp(`\\b${api}\\(`, 'g'))].length, 1, 'One issue mutation dispatch');
    const prefix = body.slice(0, body.indexOf('const response ='));
    assert.ok(prefix.includes('const runMutation ='), 'Dispatch boundary exists');
    const key = kind === 'status' ? 'explicitKey' : 'key';
    assert.match(prefix, new RegExp(`const ${key} = String\\(${input} \\|\\| ""\\)\\.trim\\(\\);`), 'Own key is derived only from explicit input');
    assert.equal([...prefix.matchAll(new RegExp(`(?<![.\\w])${key}\\s*=(?![=>])`, 'g'))].length, 1, 'Own-key alias cannot be reassigned');
    if (kind === 'status') {
        assert.match(prefix, /const singleIssueTarget = targets\[0\];/);
        assert.match(prefix, /const singleIssueKey = singleIssueTarget\.key;/);
        assert.equal([...prefix.matchAll(/(?<![.\w])singleIssueKey\s*=(?![=>])/g)].length, 1, 'Status key cannot be reassigned');
        const targets = prefix.slice(prefix.indexOf('const targets ='), prefix.indexOf('const analyticsBaseParams'));
        assert.equal(compact(targets), 'consttargets=[activeSingleIssueTarget&&activeSingleIssueTarget.key===explicitKey?activeSingleIssueTarget:{key:explicitKey,issueType:"",currentStatus:"",summary:""}];', 'Status target is exactly the own-key singleton');
    }
    // Option reads, queue cancellation and confirmed-result cache invalidation may iterate.
    // In the dispatch prefix only the existing singleton projection is allowed to iterate.
    const dispatch = prefix.replace(/targets\.map\(\(target\) => target\.key\)/g, 'ownKeyProjection');
    assert.doesNotMatch(dispatch, /\b(?:for|while)\s*\(|\.(?:map|flatMap|forEach|reduce)\s*\(|\b(?:selectedTasks|selectedStories|children|childTasks)\b/, 'Mutation construction cannot widen or repeat the write');
}

function siblingSitePolicy(file, source, binding) {
    const elements = elementProps(source, binding.symbol);
    const sites = binding.callSites.filter(site => site.path === file);
    assert.equal(elements.length, sites.length, `${binding.symbol}: registered call-site count`);
    elements.forEach((props, index) => {
        const site = sites[index];
        assert.doesNotMatch(props, /\.\.\./, 'Menu props cannot hide ownership');
        assert.ok(compact(props).includes(`onSubmit:${site.handler},`) || compact(props).endsWith(`onSubmit:${site.handler}}`), `${binding.symbol}: bare handler`);
        if (site.key) assert.ok(compact(props).includes(`epicKey:${site.key},`) || (site.key === 'epicKey' && /\bepicKey\s*[,}]/.test(props)), 'Project Track receives displayed Epic key');
        else {
            const match = props.match(/\bissue:\s*/);
            if (!match) { assert.equal(site.issue, 'issue'); assert.match(props, /\bissue\s*[,}]/); return; }
            const start = match.index + match[0].length;
            const issue = props[start] === '{' ? balanced(props, start) : props.slice(start).match(/^[\w.]+/)[0];
            assert.equal(compact(issue), compact(site.issue), 'Priority receives displayed issue');
        }
    });
}

const productionFiles = filesUnder('frontend/src');
const sources = new Map(productionFiles.map(file => [file, read(file)]));

test('registry paths, symbols and all Jira issue/capacity API exports resolve by effect', () => {
    assert.equal(registry.hooks.length, 4);
    for (const entry of [...registry.hooks, ...registry.components, ...registry.apiEffects, registry.boardDrop, registry.capacity, registry.capacityReconcilePush, registry.statusPill, ...registry.exemptions]) {
        assert.ok(fs.existsSync(path.join(root, entry.path)), entry.path);
        if (entry.symbol) assert.match(normalize(read(entry.path)), new RegExp(`\\b${entry.symbol}\\b`), `${entry.path}: ${entry.symbol}`);
    }
    for (const file of new Set(registry.apiEffects.map(entry => entry.path))) {
        const exports = apiExports(read(file));
        const entries = registry.apiEffects.filter(entry => entry.path === file);
        assert.deepEqual(exports.sort(), entries.map(entry => entry.symbol).sort(), `${file}: unclassified or stale export`);
        entries.forEach(entry => assert.ok(['read', 'jira-write'].includes(entry.effect), 'Known API effects only'));
    }
    assert.equal(new Set(registry.classHooks).size, registry.classHooks.length);
    assert.ok(registry.classHooks.length > 0);
    registry.exemptions.forEach(entry => assert.ok(entry.reason.length > 30, 'Storage exemptions need a reason'));
    assert.deepEqual(registry.classHookMap.map(entry => entry.class), registry.classHooks);
    registry.classHookMap.forEach(entry => entry.paths.forEach(file => { assert.ok(fs.existsSync(path.join(root, file))); assert.ok(read(file).includes(`.${entry.class}`), `${entry.class}: stylesheet symbol resolves`); }));
});

test('production imports obey API owners, hook hosts and presentational boundaries', () => {
    for (const [file, source] of sources) importPolicy(file, source);
    for (const component of registry.components) {
        presentationalPolicy(component.path, read(component.path));
    }
    assert.match(read('frontend/src/eng/useEngIssueFieldEdits.js'), /const updateField = options\.updateField \|\| updateIssueField;/, 'Controller test seam remains available');
});

test('four mutation hooks each have exactly one production call in App', () => {
    for (const hook of registry.hooks) {
        let calls = 0;
        for (const [file, source] of sources) {
            const code = normalize(source).replace(new RegExp(`function ${hook.symbol}\\s*\\(`, 'g'), 'function declaredHook(');
            const found = [...code.matchAll(new RegExp(`\\b${hook.symbol}\\s*\\(`, 'g'))].length;
            if (found) assert.equal(file, hook.host, `${hook.symbol}: host mismatch`);
            calls += found;
        }
        assert.equal(calls, hook.calls, `${hook.symbol}: registered host count`);
        assert.match(normalize(read(hook.host)), new RegExp(`function ${hook.hostSymbol}\\(`));
    }
});

test('six status sites use bare handlers and preserve the exact displayed issue', () => {
    assert.equal(registry.status.callSites.reduce((sum, site) => sum + site.issues.length, 0), 6);
    for (const [file, source] of sources) statusSitePolicy(file, source, registry.status.callSites.find(site => site.path === file));
    assert.ok(compact(normalize(read(registry.status.component))).includes(compact(registry.status.forward)), 'Menu forwards its own issue, never active target/children');
    statusHandlerPolicy(read(registry.status.handlerPath));
    assert.ok(compact(normalize(read(registry.boardDrop.path))).includes(compact(registry.boardDrop.forward)), 'Board drop retains dragged Epic own-key handoff');
});

test('mutation payloads and editor/capacity adapters retain singleton own-key targets', () => {
    for (const [kind, hook] of [['status', 'useEngStatusTransitions'], ['priority', 'useEngPriorityTransitions'], ['track', 'useEngProjectTrackTransitions'], ['field', 'useEngIssueFieldEdits']]) mutationTargetPolicy(read(`frontend/src/eng/${hook}.js`), kind);
    for (const binding of registry.bindings) for (const [file, source] of sources) siblingSitePolicy(file, source, binding);
    const statusSource = read('frontend/src/eng/useEngStatusTransitions.js');
    const statusCode = normalize(statusSource);
    assert.equal([...statusCode.matchAll(/\btransitionIssues\(/g)].length, 1, 'The status hook keeps one transitionIssues( call');
    assert.match(statusCode, /issueKeys: targets\.map\(\(target\) => target\.key\)/);
    singletonWriterPolicy(read('frontend/src/eng/useEngPriorityTransitions.js'), 'updateIssuePriorities', 'issueKeys', 'key');
    singletonWriterPolicy(read('frontend/src/eng/useEngProjectTrackTransitions.js'), 'updateIssueProjectTrack', 'issueKey', 'key');
    const status = callbackBody(read('frontend/src/eng/useEngStatusTransitions.js'), 'submitStatusTransition');
    assert.match(status, /typeof explicitTargetKey !== "string"/);
    assert.match(status, /const explicitKey = String\(explicitTargetKey \|\| ""\)\.trim\(\)/);
    const start = status.indexOf('const targets =');
    const end = status.indexOf('const analyticsBaseParams');
    const targets = status.slice(start, end);
    assert.match(targets, /const targets = \[/);
    assert.doesNotMatch(targets, /\.\.\.|\.(?:map|flatMap|forEach|reduce)\s*\(|selected|children|stories|tasks/);
    assert.match(targets, /key: explicitKey/);
    for (const binding of registry.bindings) assert.ok(compact(normalize(read(binding.component))).includes(compact(binding.forward)), `${binding.symbol}: own-key forwarding`);
    for (const site of registry.editors.openSites) {
        const code = compact(normalize(read(site.path)));
        assert.ok(code.includes(`openEditor({issueKey:${site.key},`), `${site.path}: editor opens its displayed key`);
    }
    const editor = compact(normalize(read('frontend/src/eng/useEngIssueFieldEdits.js')));
    assert.ok(editor.includes('enqueueMutation([editor.issueKey],'));
    assert.ok(editor.includes('updateField(frozen.backendUrl,editor.issueKey,'));
    assert.ok(compact(normalize(read(registry.capacity.path))).includes('updateCapacityRequest(candidate.issueKey,'));
    // The card push is a second, distinct pin: that Team's own matched ticket, never another row's or a batch.
    const pushCode = compact(normalize(read(registry.capacityReconcilePush.path)));
    assert.equal(registry.capacityReconcilePush.pin, 'updateCapacityRequest(row.candidate.issueKey,');
    assert.equal(pushCode.split(registry.capacityReconcilePush.pin).length - 1, 1, 'capacityReconcilePush: exactly one push call site');
    assert.equal(pushCode.split('updateCapacityRequest(').length - 1, 2, 'The card keeps exactly the editor and push writes');
    assert.ok(compact(normalize(read(registry.capacity.host))).includes('updateCapacity(BACKEND_URL,issueKey,payload,options)'));
});

test('StatusPill event handlers are restricted to its registered menu', () => {
    for (const [file, source] of sources) passivePillPolicy(file, source);
});

test('adversarial imports and production injected writers fail while comments do not grant authority', () => {
    const intruder = 'frontend/src/issues/Intruder.jsx';
    for (const source of [
        "import { transitionIssues as mutate } from '../api/jiraIssueApi.js'; mutate();",
        "import * as api from '../api/jiraIssueApi.js'; api.transitionIssues();",
        "const api = await import('../api/jiraIssueApi.js'); api.transitionIssues();",
        "const api = require('../api/jiraIssueApi.js'); api['transitionIssues']();",
        "const modulePath = '../api/jiraIssueApi.js'; const api = await import(modulePath);",
        "const api = await import('../api/' + 'jiraIssueApi.js');",
        "import Pill from '../ui/StatusPill.jsx'; <Pill onClick={write} />;",
        "import Menu from './StatusTransitionMenu.jsx'; <Menu onSubmit={write} />;",
        "export { transitionIssues } from '../api/jiraIssueApi.js';",
        "import { useEngStatusTransitions as hook } from '../eng/useEngStatusTransitions.js'; hook({});",
        "useEngIssueFieldEdits({ updateField: injectedWriter });",
        "const options = { ['updateField']: injectedWriter }; useEngIssueFieldEdits(options);",
        "useEngIssueFieldEdits({ ['update' + 'Field']: injectedWriter });",
        "useEngIssueFieldEdits({ ...hiddenWriter });",
        "const { default: Pill } = await import('../ui/StatusPill.jsx'); <Pill onClick={write} interactive />;",
        "const { default: Menu } = require('./StatusTransitionMenu.jsx'); <Menu onSubmit={write} />;",
        "const { default: Menu } = await import('./StatusTransitionMenu.jsx'); <Menu onSubmit={write} />;",
        "import { transitionIssues } from '../api/jiraIssueApi'; transitionIssues();",
        "import * as api from '../api/jiraIssueApi'; api.transitionIssues();",
        "import Pill from '../ui/StatusPill'; <Pill onClick={write} />;",
        "const { default: Pill } = await import('../ui/StatusPill'); <Pill onClick={write} />;",
    ]) assert.throws(() => importPolicy(intruder, source), /bypass|owned|registered|host|injection|alias/);
    assert.doesNotThrow(() => importPolicy(intruder, '// transitionIssues updateField\nexport const display = 1;'));
});

test('adversarial Epic child/selection closures and bare-handler widening fail', () => {
    const site = registry.status.callSites.find(entry => entry.path.endsWith('EpicBlock.jsx'));
    const issue = site.issues[0];
    for (const handler of [
        'targetStatus => handleSubmitStatusTransition(targetStatus, epicGroup.children)',
        'targetStatus => epicGroup.children.forEach(child => handleSubmitStatusTransition(targetStatus, child))',
        'targetStatus => handleSubmitStatusTransition(targetStatus, selectedTasks)',
    ]) assert.throws(() => statusSitePolicy(site.path, `<StatusTransitionMenu issue={${issue}} onSubmit={${handler}} />`, site), /bare/);
    const original = read(registry.status.handlerPath);
    const forwarded = 'submitStatusTransition(targetStatus, issue.key, options)';
    assert.ok(original.includes(forwarded));
    assert.doesNotThrow(() => statusHandlerPolicy(original));
    assert.doesNotThrow(() => statusHandlerPolicy(original.replace(forwarded, 'submitStatusTransition(targetStatus, issue.key)')));
    for (const widened of [
        'submitStatusTransition(targetStatus, issue.children.map(child => child.key))',
        'submitStatusTransition(targetStatus, issue.key, selectedKeys)',
        'submitStatusTransition(targetStatus, issue.key, options, issue.children)',
        'submitStatusTransition(targetStatus, selectedKey, options)',
    ]) assert.throws(() => statusHandlerPolicy(original.replace(forwarded, widened)), /widen|key/);
    assert.throws(() => singletonWriterPolicy("transitionIssues(backendUrl, { issueKeys: epic.children.map(child => child.key), targetStatus: 'Done' });", 'transitionIssues', 'issueKeys', 'singleIssueKey'), /own-key/);
    assert.throws(() => singletonWriterPolicy("transitionIssues(backendUrl, { issueKeys: [singleIssueKey, ...selectedKeys] });", 'transitionIssues', 'issueKeys', 'singleIssueKey'), /own-key|iteration/);
    assert.doesNotThrow(() => singletonWriterPolicy("const options = rows.map(row => row.option); queue.forEach(job => job.abort()); transitionIssues(backendUrl, { issueKeys: [singleIssueKey] });", 'transitionIssues', 'issueKeys', 'singleIssueKey'));
});

test('adversarial passive-pills and hidden status props fail', () => {
    for (const source of ['<StatusPill onClick={write} />', '<StatusPill {...hidden} />', '<StatusPill onPointerDown={write} />', '<StatusPill interactive />']) {
        assert.throws(() => passivePillPolicy('frontend/src/epm/Passive.jsx', source), /passive|spread/);
    }
    const site = registry.status.callSites[0];
    assert.throws(() => statusSitePolicy(site.path, '<><StatusTransitionMenu {...hidden} /><StatusTransitionMenu {...hidden} /></>', site), /hide/);
});


test('adversarial hook aliases and repeated dispatch fail without banning option iteration', () => {
    for (const [kind, hook, originalKey, widenedKey] of [
        ['status', 'useEngStatusTransitions', 'const singleIssueKey = singleIssueTarget.key;', 'const singleIssueKey = epic.children.map(child => child.key);'],
        ['priority', 'useEngPriorityTransitions', "const key = String(issueKey || '').trim();", 'const key = selectedStories.map(story => story.key);'],
        ['track', 'useEngProjectTrackTransitions', "const key = String(epicKey || '').trim();", 'const key = epic.children.map(story => story.key);'],
        ['field', 'useEngIssueFieldEdits', 'const editor = state.activeEditor;', 'const editor = selectedStories[0];'],
    ]) {
        const source = read(`frontend/src/eng/${hook}.js`);
        assert.ok(source.includes(originalKey), `${hook}: adversarial insertion point`);
        assert.throws(() => mutationTargetPolicy(source.replaceAll(originalKey, widenedKey), kind), /key|target|editor|Editor/);
    }
    const source = read('frontend/src/eng/useEngPriorityTransitions.js');
    assert.throws(() => mutationTargetPolicy(source.replace('return updateIssuePriorities(backendUrl, {', 'for (const child of epic.children) updateIssuePriorities(backendUrl, { issueKeys: [child.key] }); return updateIssuePriorities(backendUrl, {'), 'priority'), /dispatch/);
    assert.doesNotThrow(() => mutationTargetPolicy(source, 'priority'));
});

test('local writer references cannot alias, escape or add a second dispatch', () => {
    for (const [kind, hook, api] of [
        ['status', 'useEngStatusTransitions', 'transitionIssues'],
        ['priority', 'useEngPriorityTransitions', 'updateIssuePriorities'],
        ['track', 'useEngProjectTrackTransitions', 'updateIssueProjectTrack'],
        ['field', 'useEngIssueFieldEdits', 'updateField'],
    ]) {
        const file = `frontend/src/eng/${hook}.js`;
        const source = read(file);
        const insertion = kind === 'field' ? 'const editor = state.activeEditor;' : 'const runMutation =';
        assert.ok(source.includes(insertion), `${hook}: adversarial insertion point`);
        for (const extra of [
            `const writeAnother = ${api}; writeAnother(backendUrl, { issueKeys: ['CHILD-1'], priorityId: targetPriorityId });`,
            `const writers = { write: ${api} }; writers.write(backendUrl, { issueKeys: ['CHILD-1'] });`,
            `queueMicrotask(${api});`,
            `${api}(backendUrl, { issueKeys: ['CHILD-1'] });`,
            `${api}.call(null, backendUrl, { issueKeys: ['CHILD-1'] });`,
        ]) {
            const altered = source.replace(insertion, extra + insertion);
            assert.throws(() => importPolicy(file, altered), /writer reference|Field API/);
            assert.throws(() => mutationTargetPolicy(altered, kind), /writer reference|Field API/);
        }
        const aliasedDispatch = source.replace(`${api}(`, 'writeAnother(').replace(insertion, `const writeAnother = ${api};${insertion}`);
        assert.throws(() => importPolicy(file, aliasedDispatch), /dispatched directly/);
        assert.throws(() => mutationTargetPolicy(aliasedDispatch, kind), /dispatched directly/);
        assert.doesNotThrow(() => importPolicy(file, source));
        assert.doesNotThrow(() => mutationTargetPolicy(source, kind));
    }
    const file = 'frontend/src/eng/useEngIssueFieldEdits.js';
    const source = read(file);
    assert.throws(() => importPolicy(file, source + '\nconst leaked = updateIssueField;'), /Field API/);
    assert.doesNotThrow(() => importPolicy(file, source));
    const host = registry.capacity.host;
    assert.throws(() => importPolicy(host, read(host) + '\nconst leaked = updateCapacity;'), /writer reference/);
});

test('local hook and presentation aliases cannot hide calls or rendered write props', () => {
    const host = registry.hooks[0].host;
    const app = read(host);
    for (const hook of registry.hooks) {
        for (const extra of [
            `const extraHook = ${hook.symbol}; extraHook({});`,
            `const hooks = { extra: ${hook.symbol} }; hooks.extra({});`,
            `queueMicrotask(${hook.symbol});`,
        ]) assert.throws(() => importPolicy(host, app + '\n' + extra), /writer reference/);
    }
    const intruder = 'frontend/src/issues/Intruder.jsx';
    for (const component of [...registry.components, registry.statusPill]) {
        const relative = path.posix.relative(path.posix.dirname(intruder), component.path);
        const modulePath = relative.startsWith('.') ? relative : `./${relative}`;
        const imported = `import ${component.symbol} from '${modulePath}';`;
        for (const extra of [
            `const Alias = ${component.symbol}; <Alias interactive onClick={writeChildren} onSubmit={status => children.forEach(child => write(status, child))} />;`,
            `const components = { Alias: ${component.symbol} }; <components.Alias interactive onClick={writeChildren} />;`,
            `renderIndirect(${component.symbol});`,
        ]) assert.throws(() => importPolicy(intruder, imported + extra), /local alias\/reference/);
        assert.doesNotThrow(() => importPolicy(intruder, imported + `<${component.symbol} />;`));
    }
    assert.doesNotThrow(() => importPolicy(host, app));
});


test('effect inventory detects const, default, aliases and class exports without executing API code', () => {
    assert.deepEqual(apiExports('export const write = () => {}; export class Writer {}; export default function mutate() {};'), ['Writer', 'default', 'write']);
    const source = read('frontend/src/api/jiraIssueApi.js') + '\nexport const rogueWrite = () => {};';
    assert.throws(() => assert.deepEqual(apiExports(source).sort(), registry.apiEffects.filter(entry => entry.path === 'frontend/src/api/jiraIssueApi.js').map(entry => entry.symbol).sort()), /rogueWrite/);
});


test('presentational components reject direct transport bypasses', () => {
    for (const transport of ['fetch', 'trackedFetch', 'apiFetch']) assert.throws(() => presentationalPolicy('frontend/src/issues/StatusTransitionMenu.jsx', `${transport}('/api/issues/transitions', { method: 'POST' });`), /transport/);
    assert.doesNotThrow(() => presentationalPolicy('frontend/src/issues/StatusTransitionMenu.jsx', '// fetch is forbidden here\nexport const display = 1;'));
});


// #311 Task 4: My Team's stored Team capacity number (application storage, never Jira). One call site reads the Team's number
// and one saves it, through the plain functions of `assigneeCapacityApi.js`; never Planning's controller, the Jira capacity
// adapter, its mirror or reconcile, the previous-Sprint prefill or the per-person document read.
function storedCapacityPolicy(files) {
    const entry = registry.storedCapacity;
    assert.ok(entry, 'docs/design-system.md registers the My Team stored-number call site (storedCapacity)');
    assert.ok(fs.existsSync(path.join(root, entry.path)), entry.path);
    assert.deepEqual(entry.symbols, ['readPlannedNumbers', 'saveAssigneeCapacity']);
    const capacityWriter = registry.myTeamCapacityWrite?.path;
    for (const [file, source] of files) {
        if (!file.startsWith('frontend/src/myTeam/')) continue;
        const code = normalize(source);
        const imports = [...code.matchAll(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g)];
        for (const [, specifiers, relative] of imports) {
            const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), relative));
            // The one registered capacity adapter may import capacityApi (checked by myTeamCapacityWritePolicy); nothing may import jiraIssueApi.
            assert.doesNotMatch(target, file === capacityWriter ? /api\/jiraIssueApi(?:\.js)?$/ : /api\/(?:capacityApi|jiraIssueApi)(?:\.js)?$/, `${file}: My Team never imports a Jira capacity or issue writer outside the registered capacity adapter`);
            assert.doesNotMatch(target, /usePlanningAssigneeCapacity|planningAssigneeCapacityController|useEngCapacity|PlanningTeamCapacityCards/, `${file}: Planning's capacity owners are not hosted`);
            if (!/api\/assigneeCapacityApi(?:\.js)?$/.test(target)) continue;
            assert.equal(file, entry.path, `${file}: only ${entry.path} calls the stored-number API`);
            assert.match(specifiers.trim(), /^\{[\s\S]*\}$/, `${file}: named imports only`);
            const names = specifiers.replace(/[{}]/g, '').split(',').map(value => value.trim()).filter(Boolean);
            assert.deepEqual(names.sort(), entry.symbols, `${file}: exactly the read and save functions, no aliases`);
        }
        assert.doesNotMatch(code, file === capacityWriter ? /createAssigneeCapacityController|fetchAssigneeCapacity|\/api\/capacity\b/ : /createAssigneeCapacityController|fetchAssigneeCapacity|updateCapacity|\/api\/capacity\b/, `${file}: no controller, per-person read or Jira capacity route`);
        // No My Team file reaches the stored-number route by a direct transport, around the pinned API functions.
        assert.doesNotMatch(code, /assignee-capacity/, `${file}: no direct assignee-capacity URL (only the pinned API functions)`);
    }
    const local = compact(normalize(files.get(entry.path)).replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, ''));
    for (const pin of [entry.readPin, entry.savePin]) assert.equal(local.split(compact(pin)).length - 1, 1, `${entry.path}: exactly one pinned call ${pin}`);
    for (const symbol of entry.symbols) assert.equal(local.split(symbol).length - 1, 1, `${symbol}: one direct dispatch, never aliased`);
    const editor = normalize(files.get(entry.editor));
    assert.doesNotMatch(editor, /from\s+["'][^"']*\/api\//, `${entry.editor}: the editor is presentational and imports no API`);
    assert.doesNotMatch(editor, /\b(?:fetch|trackedFetch|apiFetch)\s*\(/, `${entry.editor}: no direct transport`);
}

test('My Team stored-number call site is pinned: one read, one planned-only save, no Jira capacity path', () => {
    storedCapacityPolicy(sources);
});

test('adversarial My Team stored-number call sites fail', () => {
    const entry = registry.storedCapacity;
    assert.ok(entry, 'registered');
    const base = new Map(sources);
    const variants = [
        [entry.path, read(entry.path) + "\nexport const again = (b, s, t) => saveAssigneeCapacity(b, s, t);"],
        ['frontend/src/myTeam/Intruder.js', "import { saveAssigneeCapacity } from '../api/assigneeCapacityApi.js'; saveAssigneeCapacity();"],
        ['frontend/src/myTeam/Intruder.js', "import { updateCapacity } from '../api/capacityApi.js'; updateCapacity();"],
        ['frontend/src/myTeam/Intruder.js', "import { createAssigneeCapacityController } from '../eng/planningAssigneeCapacityController.js';"],
        [entry.editor, read(entry.editor) + "\nimport { readPlannedNumbers } from '../api/assigneeCapacityApi.js';"],
        ['frontend/src/myTeam/Intruder.js', "fetch(`/api/eng/sprints/${id}/assignee-capacity`, { method: 'PATCH' });"],
        ['frontend/src/myTeam/Intruder.js', "trackedFetch('x', '/api/eng/sprints/41/assignee-capacity/planned/read');"],
    ];
    for (const [file, source] of variants) {
        const files = new Map(base);
        files.set(file, source);
        assert.throws(() => storedCapacityPolicy(files), undefined, file);
    }
});


// #311 Task 6: the two alert-row Story Points hosts (Catch Up's alert row and My Team's attention row) are pinned before any
// wiring. Each host opens the shared controller for its own row's issue key only, with an explicit host identity, so one issue
// key has one open editor and an alert row never edits another row's (or a card's) issue. `wired` stays false until the hosting
// slice renders the editor; then every site must carry exactly one open call and one StoryPointsEditor with the pinned binding.
function alertRowSitePolicy(source, site, entry) {
    const code = compact(normalize(source));
    const opens = code.split('openEditor(').length - 1;
    const editors = elementProps(source, entry.component);
    assert.equal(opens, entry.wired ? 1 : 0, `${site.path}: ${entry.wired ? 'exactly one' : 'no'} field editor open`);
    assert.equal(editors.length, entry.wired ? 1 : 0, `${site.path}: Story Points editor count`);
    if (!entry.wired) return;
    assert.ok(code.includes(`openEditor({issueKey:${site.key},field:"storyPoints",host:"${site.host}",`), `${site.path}: the editor opens its own row key with its host identity`);
    assert.doesNotMatch(editors[0], /\.\.\./, `${site.path}: editor props cannot hide the key`);
    const props = compact(editors[0]);
    assert.ok(props.includes(`issueKey:${site.key},`) || props.endsWith(`issueKey:${site.key}}`), `${site.path}: the editor shows its own row key`);
    assert.ok(props.includes(`triggerClassName:"${entry.triggerClassName}"`), `${site.path}: shared inline Story Points slot`);
}

function alertRowEditorPolicy(files, entry = registry.alertRowEditors) {
    assert.ok(entry, 'docs/design-system.md registers the alert-row Story Points hosts (alertRowEditors)');
    assert.equal(entry.hook, registry.editors.hook);
    assert.equal(entry.api, registry.editors.api);
    assert.equal(entry.field, 'storyPoints');
    assert.equal(entry.component, 'StoryPointsEditor');
    assert.equal(entry.triggerClassName, 'task-inline-sp');
    assert.ok(registry.editors.components.includes(entry.component));
    assert.equal(typeof entry.wired, 'boolean');
    assert.deepEqual(entry.sites.map(site => site.path).sort(), ['frontend/src/eng/EngAlertsPanel.jsx', 'frontend/src/myTeam/MyTeamAttention.jsx']);
    assert.equal(new Set(entry.sites.map(site => site.host)).size, entry.sites.length, 'each alert-row host has its own identity');
    for (const site of entry.sites) {
        assert.match(site.host, /^[a-z_]+$/);
        assert.ok(files.has(site.path), site.path);
        alertRowSitePolicy(files.get(site.path), site, entry);
    }
    const controller = compact(normalize(files.get('frontend/src/eng/useEngIssueFieldEdits.js')));
    assert.ok(controller.includes('host:String(descriptor?.host||"")'), 'the controller keeps the explicit host identity of the open descriptor');
}

test('alert-row Story Points hosts are pinned with their own key and host identity before wiring', () => {
    alertRowEditorPolicy(sources);
});

test('adversarial alert-row Story Points hosts fail', () => {
    const entry = registry.alertRowEditors;
    assert.ok(entry, 'registered');
    const wired = { ...entry, wired: true };
    const site = entry.sites.find(candidate => candidate.path.endsWith('MyTeamAttention.jsx'));
    const good = `import StoryPointsEditor from '../issues/StoryPointsEditor.jsx';
export function Row({ item, items, fieldEdits }) {
    const onOpen = () => fieldEdits.openEditor({ issueKey: ${site.key}, field: 'storyPoints', host: '${site.host}', sourceSurface: 'my_team' });
    return <StoryPointsEditor issueKey={${site.key}} onOpen={onOpen} onSubmit={fieldEdits.submit} triggerClassName="task-inline-sp" />;
}`;
    assert.doesNotThrow(() => alertRowSitePolicy(good, site, wired));
    for (const source of [
        good.replace(`issueKey: ${site.key}, field`, 'issueKey: items[0].key, field'),
        good.replace(`host: '${site.host}'`, "host: 'catch_up_alert'"),
        good.replace(`issueKey={${site.key}}`, '{...hidden}'),
        good.replace('triggerClassName="task-inline-sp"', 'triggerClassName="my-own-sp"'),
        good.replace('return <', `fieldEdits.openEditor({ issueKey: ${site.key}, field: 'storyPoints', host: '${site.host}' }); return <`),
    ]) assert.throws(() => alertRowSitePolicy(source, site, wired), undefined, source);
    // Before the hosting slice flips `wired`, any editor in an alert host is an unregistered write element.
    assert.throws(() => alertRowSitePolicy(good, site, { ...entry, wired: false }));
});


// #311: an Unassigned ticket in the My Team People list is assigned in place. One pinned call opens the scoped `assignee` editor,
// both for one ticket's own key and under the explicit `my_team_people` host: the picker and a drop both go through `openAssign(key)`,
// the one pinned call (`key`, the ticket's own key). The person comes from the picker or the dropped row; nothing else is written.
function myTeamAssignPolicy(files, entry = registry.myTeamAssign) {
    assert.ok(entry, 'docs/design-system.md registers the My Team assign write (myTeamAssign)');
    assert.equal(entry.hook, registry.editors.hook);
    assert.equal(entry.api, registry.editors.api);
    assert.equal(entry.field, 'assignee');
    assert.equal(entry.component, 'IssuePersonEditor');
    assert.equal(entry.host, 'my_team_people');
    assert.ok(files.has(entry.path), entry.path);
    const local = compact(normalize(files.get(entry.path)));
    const opens = local.split('openEditor(').length - 1;
    // Every openEditor call in the People host is one registered pin: the assignee pins and the person-row Story Points pins.
    const pins = [...entry.pins, ...(registry.myTeamPersonStoryPoints?.pins || [])];
    assert.equal(opens, pins.length, `${entry.path}: only the pinned openEditor calls`);
    for (const pin of pins) assert.equal(local.split(compact(pin)).length - 1, 1, `${entry.path}: exactly one ${pin}`);
    assert.ok(local.includes(`ASSIGN_HOST="${entry.host}"`), `${entry.path}: the host constant`);
    // Call sites hand the editor only their own row's ticket key and submit through the one controller: a wrong argument,
    // a second submit path or a replaced editor identity fails here.
    for (const site of ['onOpen:()=>openStoryPoints(issue.key)', 'onSelect:edits.submit']) assert.equal(local.split(compact(site)).length - 1, 1, `${entry.path}: exactly one ${site}`);
    assert.doesNotMatch(local, /openStoryPoints\((?!issue\.key\)|key\))/, `${entry.path}: openStoryPoints takes only a row's own key`);
    assert.doesNotMatch(local, /openAssign\((?!issue\.key\)|key\)|source\.issueKey\))/, `${entry.path}: openAssign takes only a row's own key`);
    assert.ok(local.includes(compact('confirmAssignDrop({ edits, gate: gate.current, issueKey: key, editorId: drop.editorId')), `${entry.path}: a review confirms only its own editor under the gate`);
    assert.doesNotMatch(local, /\b(?:fetch|trackedFetch|updateIssueField)\s*\(/, `${entry.path}: writes go through the field-edit controller only`);
    for (const [file, source] of files) {
        if (file !== entry.path && file.startsWith('frontend/src/myTeam/')) assert.doesNotMatch(compact(normalize(source)), new RegExp(`host:["']${entry.host}["']`), `${file}: only ${entry.path} hosts ${entry.host}`);
    }
}

test('My Team assign hosts are pinned: own ticket key, one host, controller only', () => {
    myTeamAssignPolicy(sources);
});

test('adversarial My Team assign hosts fail', () => {
    const entry = registry.myTeamAssign;
    assert.ok(entry, 'registered');
    const source = read(entry.path);
    for (const [file, text] of [
        [entry.path, source.replace('issueKey: key, field: \'assignee\'', 'issueKey: issues[0].key, field: \'assignee\'')],
        [entry.path, source.replace("host: ASSIGN_HOST, issueKind: assign.issueKind, sourceSurface", "host: 'catch_up_alert', issueKind: assign.issueKind, sourceSurface")],
        [entry.path, source + "\nconst extra = (edits) => edits.openEditor({ issueKey: 'X-1', field: 'assignee', host: ASSIGN_HOST });"],
        [entry.path, source.replace('onOpen={() => openStoryPoints(issue.key)}', 'onOpen={() => openStoryPoints(issues[0].key)}')],
        [entry.path, source.replace('onSelect={edits.submit}', 'onSelect={(person) => edits.submit(person, { editorId: 1 })}')],
        [entry.path, source.replace('issueKey: key, editorId: drop.editorId', 'issueKey: key, editorId: edits.activeEditor.id')],
        ['frontend/src/myTeam/Intruder.jsx', "edits.openEditor({ issueKey: row.key, field: 'assignee', host: 'my_team_people' });"],
    ]) {
        const files = new Map(sources);
        files.set(file, text);
        if (file === entry.path) assert.notEqual(text, source, 'the variant changes the source');
        assert.throws(() => myTeamAssignPolicy(files), undefined, text.slice(0, 80));
    }
});

// DONE-my-team-edit-actions Task 0: the My Team capacity write and the person-row Story Points editor are registered before they
// are wired. `useMyTeamCapacityWrite.js` is the one My Team file that may import `updateCapacity` (named, no alias), dispatched once,
// directly, for the frozen ticket key, with no transport of its own; the file may be absent until it is wired.
function myTeamCapacityWritePolicy(files) {
    const entry = registry.myTeamCapacityWrite;
    assert.ok(entry, 'docs/design-system.md registers the My Team capacity write (myTeamCapacityWrite)');
    assert.equal(entry.symbol, 'updateCapacity');
    assert.equal(entry.featureName, 'my_team');
    const effect = registry.apiEffects.find(item => item.symbol === entry.symbol && item.path === entry.api);
    assert.ok(effect && effect.effect === 'jira-write' && effect.owners.includes(entry.path), `${entry.symbol} lists ${entry.path} as an owner`);
    for (const [file, source] of files) {
        if (!file.startsWith('frontend/src/myTeam/') || file === entry.path) continue;
        assert.doesNotMatch(normalize(source), /api\/capacityApi|\bupdateCapacity\b/, `${file}: only ${entry.path} may use the Jira capacity writer`);
    }
    if (!files.has(entry.path)) {
        assert.equal(entry.wired, false, `${entry.path}: a wired capacity write needs its file`);
        return;
    }
    const code = normalize(files.get(entry.path));
    const imports = [...code.matchAll(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g)]
        .filter(([, , relative]) => /api\/capacityApi(?:\.js)?$/.test(relative));
    assert.equal(imports.length, 1, `${entry.path}: one import of the capacity API`);
    assert.equal(imports[0][1].replace(/\s+/g, ''), '{updateCapacity}', `${entry.path}: exactly the named updateCapacity, no alias or other export`);
    const local = code.replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, '');
    directWriterReferencePolicy(local, entry.symbol);
    assert.equal(compact(local).split(compact(entry.pin)).length - 1, 1, `${entry.path}: exactly one pinned ${entry.pin}`);
    assert.doesNotMatch(local, /\b(?:fetch|trackedFetch|apiFetch)\s*\(/, `${entry.path}: writes go through updateCapacity only`);
    assert.doesNotMatch(code, /fetchCapacity|createAssigneeCapacityController|usePlanningAssigneeCapacity|PlanningTeamCapacityCards|useEngCapacity/, `${entry.path}: no reads, Planning controller or Planning card`);
}

function myTeamPersonStoryPointsPolicy(files) {
    const entry = registry.myTeamPersonStoryPoints;
    assert.ok(entry, 'docs/design-system.md registers the My Team person-row Story Points editor (myTeamPersonStoryPoints)');
    assert.equal(entry.path, registry.myTeamAssign.path);
    assert.equal(entry.field, 'storyPoints');
    assert.equal(entry.host, registry.myTeamAssign.host);
    assert.equal(entry.component, 'StoryPointsEditor');
    assert.equal(entry.api, registry.editors.api);
    assert.ok(Array.isArray(entry.pins));
    if (!entry.wired) assert.equal(entry.pins.length, 0, 'an unwired person-row editor carries no pins');
    else assert.ok(entry.pins.length > 0, 'a wired person-row editor carries its pins');
    // Pins are counted together with the assignee pins by myTeamAssignPolicy; the editor is only a registered JSX element.
    assert.ok(files.has(entry.path), entry.path);
}

test('My Team capacity write and person-row Story Points are registered before they are wired', () => {
    myTeamCapacityWritePolicy(sources);
    myTeamPersonStoryPointsPolicy(sources);
});

test('adversarial My Team capacity write fails; the valid adapter shape passes', () => {
    const entry = registry.myTeamCapacityWrite;
    const valid = "import { updateCapacity } from '../api/capacityApi.js';\nexport const send = (backendUrl, frozen, body, options) => updateCapacity(backendUrl, frozen.issueKey, body, options);\n";
    const withAdapter = text => { const files = new Map(sources); files.set(entry.path, text); return files; };
    const both = files => { storedCapacityPolicy(files); myTeamCapacityWritePolicy(files); };
    assert.doesNotThrow(() => both(withAdapter(valid)), 'the registered adapter shape is accepted');
    for (const [label, files] of [
        ['alias', withAdapter(valid.replace('{ updateCapacity }', '{ updateCapacity as save }'))],
        ['extra export', withAdapter(valid.replace('{ updateCapacity }', '{ updateCapacity, fetchCapacity }'))],
        ['second dispatch', withAdapter(valid + "export const again = (b, f, x) => updateCapacity(b, f.issueKey, x);\n")],
        ['another key', withAdapter(valid.replace('frozen.issueKey', 'other.issueKey'))],
        ['direct transport', withAdapter(valid + "export const raw = () => fetch('/api/capacity/X-1', { method: 'PATCH' });\n")],
        ['planning controller', withAdapter("import { createAssigneeCapacityController } from '../eng/planningAssigneeCapacityController.js';\n" + valid)],
        ['intruder import', new Map([...sources, ['frontend/src/myTeam/Intruder.js', "import { updateCapacity } from '../api/capacityApi.js'; updateCapacity('', 'X-1', {});"]])],
        ['intruder issue writer', new Map([...sources, ['frontend/src/myTeam/Intruder.js', "import { updateIssueField } from '../api/jiraIssueApi.js'; updateIssueField();"]])],
        ['adapter issue writer', withAdapter("import { updateIssueField } from '../api/jiraIssueApi.js';\n" + valid)],
    ]) assert.throws(() => both(files), undefined, label);
});

test('adversarial My Team People editors: an unregistered field or host fails', () => {
    const entry = registry.myTeamAssign;
    const source = read(entry.path);
    for (const extra of [
        "\nconst a = (edits) => edits.openEditor({ issueKey: key, field: 'storyPoints', host: ASSIGN_HOST });",
        "\nconst b = (edits) => edits.openEditor({ issueKey: key, field: 'summary', host: ASSIGN_HOST });",
        "\nconst c = (edits) => edits.openEditor({ issueKey: key, field: 'assignee', host: 'my_team_attention' });",
    ]) {
        const files = new Map(sources);
        files.set(entry.path, source + extra);
        assert.throws(() => myTeamAssignPolicy(files), undefined, extra.slice(0, 80));
    }
});

// #311 Task 7: the Join team write (`POST /api/my-team/join`) is the signed-in user's own watcher entry on one ticket the server
// resolves itself. The browser sends exactly `{group, team, sprint}`: never a ticket key or an account id. One call site
// (`MyTeamJoinButton.jsx`) dispatches `joinMyTeam` once; the API module owns the one POST. Pinned before the button is wired.
function myTeamJoinPolicy(files) {
    const entry = registry.myTeamJoin;
    assert.ok(entry, 'docs/design-system.md registers the My Team Join write (myTeamJoin)');
    assert.equal(entry.symbol, 'joinMyTeam');
    assert.deepEqual(entry.body, ['group', 'team', 'sprint']);
    assert.equal(entry.host, 'my_team_join');
    assert.equal(entry.featureName, 'my_team_join');
    assert.ok(files.has(entry.path), entry.path);
    assert.ok(files.has(entry.api), entry.api);
    for (const [file, source] of files) {
        const code = normalize(source);
        if (file !== entry.api) assert.doesNotMatch(code, /my-team\/join/, `${file}: only ${entry.api} knows the Join route`);
        for (const match of code.matchAll(/import\s+([\s\S]*?)\s+from\s+["']([^"']+)["'];/g)) {
            const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), match[2]));
            if (!/api\/myTeamApi(?:\.js)?$/.test(target)) continue;
            const names = match[1].replace(/[{}]/g, '').split(',').map(value => value.trim()).filter(Boolean);
            if (!names.some(name => name.split(/\s+as\s+/)[0] === entry.symbol)) continue;
            assert.equal(file, entry.path, `${file}: only ${entry.path} imports ${entry.symbol}`);
            assert.ok(names.every(name => !/\bas\b/.test(name)), `${file}: no alias of ${entry.symbol}`);
        }
    }
    const local = compact(normalize(files.get(entry.path)).replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, ''));
    assert.equal(local.split(compact(entry.callPin)).length - 1, 1, `${entry.path}: exactly one pinned call ${entry.callPin}`);
    assert.equal(local.split(entry.symbol).length - 1, 1, `${entry.symbol}: one direct dispatch, never aliased`);
    assert.doesNotMatch(local, /\b(?:fetch|trackedFetch|apiFetch)\s*\(/, `${entry.path}: the button dispatches through the API module only`);
    const api = compact(normalize(files.get(entry.api)));
    const forms = ['exportasyncfunctionjoinMyTeam(', 'exportfunctionjoinMyTeam(', 'exportconstjoinMyTeam='];
    assert.equal(forms.reduce((total, form) => total + api.split(form).length - 1, 0), 1, `${entry.api}: one Join export`);
    const start = Math.max(...forms.map(form => api.indexOf(form)));
    assert.ok(start >= 0, `${entry.api}: joinMyTeam is a plain exported function`);
    const body = balanced(api, api.indexOf('){', start) + 1);
    assert.equal(body.split('method:"POST"').length - 1, 1, `${entry.api}: one POST`);
    assert.equal(body.split('/api/my-team/join').length - 1, 1, `${entry.api}: one Join route`);
    assert.ok(body.includes('JSON.stringify({group:groupId,team:teamId,sprint:sprintValue})'), `${entry.api}: the body is exactly group, team and sprint`);
    assert.ok(body.includes('"X-Requested-With":"jira-execution-planner"') || body.includes("'X-Requested-With':'jira-execution-planner'") || /X-Requested-With/.test(body), `${entry.api}: X-Requested-With`);
    assert.ok(/X-CSRF-Token/.test(body) && /fetchCsrfToken/.test(api), `${entry.api}: a single-use CSRF token per write`);
    assert.ok(body.includes(`featureName:"${entry.featureName}"`), `${entry.api}: the pinned feature name`);
    assert.doesNotMatch(body, /ticket|accountId|issueKey/i, `${entry.api}: no ticket key or account id can ride in the Join request`);
}

test('My Team Join write is pinned: one call site, exact body, no ticket key or account id', () => {
    myTeamJoinPolicy(sources);
});

test('adversarial My Team Join call sites fail', () => {
    const entry = registry.myTeamJoin;
    assert.ok(entry, 'registered');
    const base = new Map(sources);
    const variants = [
        [entry.path, read(entry.path) + `\nexport const again = () => ${entry.symbol}('b', { groupId: 'g', teamId: 't', sprintValue: '2026Q4' });`],
        ['frontend/src/myTeam/Intruder.js', `import { ${entry.symbol} } from '../api/myTeamApi.js'; ${entry.symbol}('b', {});`],
        ['frontend/src/myTeam/Intruder.js', "fetch('/api/my-team/join', { method: 'POST' });"],
        [entry.path, read(entry.path).replace(entry.symbol, `fetch('/x'); ${entry.symbol}`)],
        [entry.api, read(entry.api).replace('JSON.stringify({ group: groupId, team: teamId, sprint: sprintValue })', 'JSON.stringify({ group: groupId, team: teamId, sprint: sprintValue, ticket: ticketKey })')],
    ];
    for (const [file, source] of variants) {
        const files = new Map(base);
        files.set(file, source);
        assert.throws(() => myTeamJoinPolicy(files), undefined, file);
    }
});

test('ordinary Assignee hosts bind the displayed key and submit through the captured editor ID', () => {
    const binding = registry.editors.ordinaryAssignee;
    assert.equal(binding.writer, registry.editors.api);
    assert.deepEqual(binding.allowedKeys, [registry.editors.keyBinding]);
    assert.equal(binding.requiresEditorId, true);
    for (const site of registry.editors.openSites) {
        const source = compact(normalize(read(site.path))).replaceAll('?.', '.');
        // The Board panel uses the same person renderer for an Epic and its child.
        const key = site.path.endsWith('EngBoardEpicPanel.jsx') ? 'issue.key' : site.key;
        assert.ok(source.includes(`${binding.handler}.({issueKey:${key},`) || source.includes(`${binding.handler}({issueKey:${key},`), site.path);
    }
    const controller = compact(normalize(read('frontend/src/eng/useEngIssueFieldEdits.js')));
    assert.ok(controller.includes("openEditor({issueKey:key,field:\"assignee\",ordinaryInline:true,"));
    assert.ok(controller.includes('onSelect:(person)=>submit(person,{editorId})'));
    const capture = controller.indexOf('consteditor=state.activeEditor;', controller.indexOf('constsubmit=async'));
    assert.ok(capture > 0 && capture < controller.indexOf('awaitvalidateInline(frozen)'));
});

test('Planning Story Points submit and close only the editor for the bound row', () => {
    const binding = registry.editors.planningStoryPoints;
    assert.equal(binding.writer, registry.editors.api);
    assert.deepEqual(binding.allowedKeys, [registry.editors.keyBinding]);
    assert.equal(binding.requiresEditorId, true);
    const host = compact(normalize(read(binding.path)));
    assert.ok(host.includes(binding.handler + '({issueKey:' + binding.key + ','));
    const controller = compact(normalize(read('frontend/src/eng/useEngIssueFieldEdits.js')));
    assert.ok(controller.includes('submit(value,{editorId:editor.id,typedBase})'));
    assert.ok(controller.includes('closeEditor(reason,editor.id)'));
});

function logWorkPolicy(files) {
    const entry = registry.myTeamLogWork;
    assert.equal(entry.symbol, 'createMyTeamWorklog');
    assert.deepEqual(entry.allowedKeys, ['draft.issueKey']);
    assert.equal(entry.issueIdBinding, 'draft.issueId');
    assert.ok(entry.body.includes('issueId'));
    assert.ok(compact(files.get('frontend/src/myTeam/MyTeamPeople.jsx')).includes('issueKey={issue.key}issueId={issue.issueId}'));
    for (const [file, source] of files) {
        const code = normalize(source);
        if (file !== entry.api) assert.doesNotMatch(code, /my-team\/worklogs/);
        if (![entry.api, entry.path].includes(file)) assert.ok(!code.includes(entry.symbol), file);
    }
    const host = compact(normalize(files.get(entry.path)));
    assert.equal(host.split(entry.symbol).length - 1, 2);
    assert.equal(host.split(compact(entry.callPin)).length - 1, 1);
    assert.doesNotMatch(host, /\b(?:fetch|trackedFetch|apiFetch)\(/);
    const api = compact(normalize(files.get(entry.api)));
    assert.equal(api.split('method:"POST"').length - 1, 2);
    const start = api.indexOf('exportasyncfunctioncreateMyTeamWorklog(');
    assert.ok(start >= 0);
    const body = balanced(api, api.indexOf('){', start) + 1);
    assert.ok(body.includes('/api/my-team/worklogs/${encodeURIComponent(issueKey)}?'));
    assert.ok(body.includes('JSON.stringify(stampWriteBody({timeSpentSeconds,started,issueId:draft.issueId,writeContext:draft.writeContext},draft.stamp))'));
    assert.match(body, /fetchCsrfToken.*shouldSend\(\).*X-CSRF-Token.*my_team_log_work/);
    assert.doesNotMatch(body, /author|accountId/);
}

test('Log work posts only the frozen ticket, never an author or a second dispatch', () => {
    logWorkPolicy(sources);
    const { path: host, api } = registry.myTeamLogWork;
    for (const [file, from, to] of [[host, 'draft.issueKey, draft, entry', 'otherKey, draft, entry'],
        [api, 'encodeURIComponent(issueKey)', 'encodeURIComponent(otherKey)'],
        [api, 'issueId: draft.issueId', 'issueId: other.issueId'],
        [api, 'started, issueId:', 'started, author, issueId:'],
        ['frontend/src/myTeam/MyTeamPeople.jsx', 'issueId={issue.issueId}', 'issueId={issues[0].issueId}']]) {
        const files = new Map(sources);
        files.set(file, read(file).replace(from, to));
        assert.throws(() => logWorkPolicy(files), undefined, from);
    }
});
