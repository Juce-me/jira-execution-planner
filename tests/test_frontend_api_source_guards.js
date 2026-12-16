const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { readOwnerSource } = require('./frontend_source_helpers');

const frontendSrcPath = path.join(__dirname, '..', 'frontend', 'src');
const apiPathSegment = `${path.sep}api${path.sep}`;
// Raw API endpoint literals belong under frontend/src/api.
const allowedTransitionalWrappers = new Set();

test('first-run guide owns no endpoint literals and save auth outcomes stay in dashboard state', () => {
    const guide = readSource(path.join(frontendSrcPath, 'settings', 'FirstRunGroupConfigurationGuide.jsx'));
    const saveHook = readSource(path.join(frontendSrcPath, 'settings', 'useSharedConfigSave.js'));
    assert.doesNotMatch(guide, /\/api\//);
    assert.ok(saveHook.includes('authRequired: true'));
    assert.ok(saveHook.includes('pendingSections'));
    assert.ok(saveHook.includes('committedSections'));
});

function listSourceFiles(root, include = name => /\.(?:js|jsx|mjs|ts|tsx)$/.test(name)) {
    if (!fs.existsSync(root)) return [];
    const entries = fs.readdirSync(root, { withFileTypes: true });
    return entries.flatMap((entry) => {
        const fullPath = path.join(root, entry.name);
        if (entry.isDirectory()) return listSourceFiles(fullPath, include);
        return include(entry.name) ? [fullPath] : [];
    });
}

function readSource(filePath) {
    return fs.readFileSync(filePath, 'utf8');
}

function relativeFile(filePath) {
    return path.relative(path.join(__dirname, '..'), filePath);
}

test('navigation-only auth API routes are never fetched', () => {
    const violations = listSourceFiles(frontendSrcPath, () => true)
        .filter(filePath => readSource(filePath).includes('/api/auth/atlassian/'))
        .map(relativeFile);
    assert.deepEqual(violations, []);
});

function loadHttpHelpers() {
    const helperPath = path.join(frontendSrcPath, 'api', 'http.js');
    assert.ok(fs.existsSync(helperPath), 'Expected frontend/src/api/http.js to exist');
    const source = readSource(helperPath)
        .replace(/import\s+\{[^}]+\}\s+from\s+'[^']+';\n?/g, '')
        .replaceAll('export async function ', 'async function ')
        .replaceAll('export function ', 'function ')
        .replaceAll('export class ', 'class ');
    class TestAuthenticationRequiredError extends Error {
        constructor(state = {}) {
            super('Authentication is required to continue.');
            this.name = 'AuthenticationRequiredError';
            this.status = 401;
            this.code = 'auth_required';
            this.loginUrl = state.loginUrl || '/login?reason=session_expired';
        }
    }
    return new Function(
        'trackApiResult',
        'AuthenticationRequiredError',
        'publishAuthenticationRequired',
        'readPendingAuthenticationRequired',
        'takeEarlyResponse',
        'earlyTimingOf',
        `${source}; return { apiFetch, json, jsonOrStructuredError, getJson, postJson, trackedFetch };`,
    )(() => {}, TestAuthenticationRequiredError, () => ({ loginUrl: '/login?reason=session_expired' }), () => null, () => null, () => undefined);
}

test('the common HTTP boundary does not import the analytics singleton', () => {
    const source = readSource(path.join(frontendSrcPath, 'api', 'http.js'));
    assert.ok(!source.includes("../analytics/analytics.js"));
    assert.ok(source.includes('globalThis?.JepAnalytics?.trackApiResult?.('));
});

test('connection recovery state stays tab-local, side-effect free, and separate from auth resume', () => {
    const recovery = readSource(path.join(frontendSrcPath, 'api', 'connectionRecoveryState.js'));
    const authResume = readSource(path.join(frontendSrcPath, 'api', 'authResumeState.js'));

    assert.match(recovery, /sessionStorage/);
    assert.doesNotMatch(recovery, /localStorage|\bfetch\b|addEventListener|JepAnalytics|track[A-Z]/);
    assert.doesNotMatch(recovery, /apiToken|accessToken|refreshToken|authorization|email/);
    assert.doesNotMatch(authResume, /configurationDraft|scenarioOverrides|localOverrides/);
});

function loadApiModule(fileName, exportNames, dependencies = {}) {
    const modulePath = path.join(frontendSrcPath, 'api', fileName);
    assert.ok(fs.existsSync(modulePath), `Expected frontend/src/api/${fileName} to exist`);
    const source = readSource(modulePath)
        .replace(/import\s+\{[^}]+\}\s+from\s+'\.\/http\.js';\n?/, '')
        .replace(/import\s+\{[^}]+\}\s+from\s+'\.\/authApi\.js';\n?/, '')
        .replace(/import\s+\{[^}]+\}\s+from\s+'\.\.\/workStructure\/[A-Za-z]+\.js';\n?/g, '')
        .replaceAll('export async function ', 'async function ')
        .replaceAll('export const ', 'const ')
        .replaceAll('export function ', 'function ')
        .replaceAll('export class ', 'class ');
    const mergedDependencies = {
        apiFetch: (url, options) => fetch(url, options),
        trackedFetch: (_apiSurface, url, options) => fetch(url, options),
        // Work-configuration context is absent in these wrappers' contract tests.
        runInWorkContext: (init, start) => start(init), stampParams: params => params, stampBody: body => body,
        applyContextToParams: params => params, contextSelector: () => ({}),
        // Own-key write stamping is a no-op while no configuration is active (unpromoted shapes stay byte-identical).
        stampWriteBody: body => body, stampWriteParams: params => params,
        isStaleWorkContextError: () => false, reportWorkContextStale: () => {}, workWriteErrorMessage: () => null,
        getActiveWorkContext: () => null, sameCatalogContext: () => true,
        // authApi's shared single-use token read, routed through the injected HTTP helpers.
        fetchCsrfToken: backendUrl => (dependencies.getJson
            || ((url, _label, options) => fetch(url, options).then(response => response.json())))(
            `${backendUrl}/api/auth/csrf`, 'CSRF token',
            { cache: 'no-cache', headers: { 'X-Requested-With': 'jira-execution-planner' } }),
        ...dependencies,
    };
    if (/\bconst fetchCsrfToken\b/.test(source)) delete mergedDependencies.fetchCsrfToken;
    const names = Object.keys(mergedDependencies);
    const values = Object.values(mergedDependencies);
    return new Function(...names, `${source}; return { ${exportNames.join(', ')} };`)(...values);
}

function jsonResponse(payload = {}) {
    return {
        ok: true,
        status: 200,
        json: async () => payload,
    };
}

async function withMockFetch(callback, responseFactory = () => jsonResponse({ ok: true })) {
    const originalFetch = global.fetch;
    const calls = [];
    global.fetch = async (url, options) => {
        calls.push({ url, options });
        return responseFactory(url, options, calls.length - 1);
    };

    try {
        await callback(calls);
    } finally {
        global.fetch = originalFetch;
    }
}

function assertJsonHeader(options) {
    const headers = new Headers(options.headers || {});
    assert.equal(headers.get('Content-Type'), 'application/json');
}

test('backend URL resolver uses same origin for hosted HTTP pages', () => {
    const { resolveBackendUrl } = loadApiModule('backendUrl.js', ['resolveBackendUrl']);

    assert.equal(resolveBackendUrl({
        BACKEND_URL: '',
        location: { protocol: 'https:', origin: 'https://planner.example.test' },
    }), 'https://planner.example.test');

    assert.equal(resolveBackendUrl({
        BACKEND_URL: '',
        location: { protocol: 'http:', origin: 'http://localhost:5051' },
    }), 'http://localhost:5051');
});

test('backend URL resolver preserves explicit override and file fallback', () => {
    const { resolveBackendUrl } = loadApiModule('backendUrl.js', ['resolveBackendUrl']);

    assert.equal(resolveBackendUrl({
        BACKEND_URL: 'https://api.example.test',
        location: { protocol: 'https:', origin: 'https://planner.example.test' },
    }), 'https://api.example.test');

    assert.equal(resolveBackendUrl({
        BACKEND_URL: '',
        location: { protocol: 'file:', origin: 'null' },
    }), 'http://localhost:5050');
});

test('dashboard no longer hardcodes 5050 for HTTP-served pages', () => {
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    assert.ok(!dashboardSource.includes('`${window.location.protocol}//${window.location.hostname}:${DEFAULT_BACKEND_PORT}`'));
});

test('EPM frontend modules do not call ENG, planning, or scenario endpoints', () => {
    const epmFiles = listSourceFiles(path.join(frontendSrcPath, 'epm'));
    assert.ok(epmFiles.length > 0, 'Expected EPM frontend modules to exist');

    const forbiddenPatterns = [
        /\/api\/tasks-with-team-name\b/,
        /\/api\/backlog-epics\b/,
        /\/api\/capacity\b/,
        /\/api\/capacity\/config\b/,
        /\/api\/dependencies\b/,
        /\/api\/missing-info\b/,
        /\/api\/planned-capacity\b/,
        /\/api\/scenario\b/,
        /\/api\/scenario\//,
    ];

    const violations = epmFiles.flatMap((filePath) => {
        const source = readSource(filePath);
        return forbiddenPatterns
            .filter((pattern) => pattern.test(source))
            .map((pattern) => `${relativeFile(filePath)} matched ${pattern}`);
    });

    assert.deepEqual(violations, []);
});

test('ENG frontend modules do not call EPM endpoints after ENG extraction exists', () => {
    const engFiles = listSourceFiles(path.join(frontendSrcPath, 'eng'));
    const violations = engFiles
        .filter((filePath) => /\/api\/epm(?:\/|\b)/.test(readSource(filePath)))
        .map(relativeFile);

    assert.deepEqual(violations, []);
});

test('frontend API endpoint literals live in api modules or approved transitional wrappers', () => {
    const endpointLiteralFiles = listSourceFiles(frontendSrcPath)
        .filter((filePath) => /(^|[^.])\/api\//.test(readSource(filePath)));

    const violations = endpointLiteralFiles
        .filter((filePath) => !filePath.includes(apiPathSegment))
        .filter((filePath) => !allowedTransitionalWrappers.has(filePath))
        .map(relativeFile);

    assert.deepEqual(violations, []);
});

const lazyLoaderOwner = 'frontend/src/components/lazyViewLoaders.js';
const mountedManifestFetch = "fetch(manifestUrl.href, { cache: 'no-store' })";

function withoutMountedManifestFetch(source) {
    for (const pin of [
        'export function validateLazyViewManifest(manifest, buildId)',
        'export function createLazyViewLoader({ viewId, initialLoad })',
        'async function readMountedManifest()',
        "const mountedBuildId = typeof __JEP_DASHBOARD_BUILD_ID__ === 'string' ? __JEP_DASHBOARD_BUILD_ID__ : 'source-probe';",
        "document.getElementById('dashboard-entry')",
        'if (!script || !/^[a-f0-9]{64}$/.test(mountedBuildId)) throw createStaleBuildError();',
        'const entryUrl = new URL(script.src, document.baseURI);',
        'if (entryUrl.origin !== window.location.origin) throw createStaleBuildError();',
        'const manifestUrl = new URL(`lazy-views-${mountedBuildId}.json`, entryUrl);',
        'manifest.schemaVersion !== 1 || manifest.buildId !== buildId',
        'manifest = validateLazyViewManifest(await response.json(), mountedBuildId);',
        'if (url.origin !== entryUrl.origin) throw createStaleBuildError();',
    ]) {
        assert.ok(source.includes(pin), `Mounted static manifest contract is missing: ${pin}`);
    }
    assert.doesNotMatch(source, /\/api\//, 'Lazy asset recovery must not own application API endpoints');
    assert.equal(source.split(mountedManifestFetch).length - 1, 1, 'Expected exactly one approved static manifest fetch');
    const remainingSource = source.replace(mountedManifestFetch, '');
    assert.doesNotMatch(remainingSource, /\bfetch\s*\(/, 'Lazy asset recovery must not add native fetch calls');
    return remainingSource;
}

const httpBoundaryOwner = 'frontend/src/api/http.js';
const earlyBootstrapOwner = 'frontend/src/api/earlyBootstrap.js';
const earlyBootstrapFetch = "fetch(request.url, { ...request.init, signal: controller.signal, credentials: 'same-origin', referrerPolicy: 'no-referrer', redirect: 'manual' })";
const bufferedResponseFetch = "response = (early ? await early.promise : null) || await fetch(url, { ...options, redirect: 'manual' });";
const nativeFetchCall = /\bfetch\s*\(/g;

function countNativeFetches(source) {
    return (source.match(nativeFetchCall) || []).length;
}

function functionBody(source, header) {
    const start = source.indexOf(header);
    assert.ok(start >= 0, `Shared HTTP boundary is missing: ${header}`);
    const end = source.indexOf('\n}\n', start);
    return source.slice(start, end < 0 ? source.length : end);
}

// The shared boundary keeps exactly its two native fetch calls: the buffered performApiFetch (which
// adopts an early startup response first) and the streaming apiFetchHeaders.
function assertBoundaryFetches(source) {
    const buffered = functionBody(source, 'async function performApiFetch(url, options) {');
    const streaming = functionBody(source, 'export async function apiFetchHeaders(url, options = {}) {');
    assert.ok(buffered.includes('const early = takeEarlyResponse(url, options);'), 'performApiFetch must offer each read to the early registry');
    assert.ok(buffered.includes(bufferedResponseFetch), 'performApiFetch must adopt the early response before its own manual redirect fetch');
    assert.equal(countNativeFetches(buffered), 1, 'Expected one native fetch in performApiFetch');
    assert.equal(countNativeFetches(streaming), 1, 'Expected one native fetch in apiFetchHeaders');
    assert.equal(countNativeFetches(source), 2, 'Expected exactly two native fetch calls in the shared HTTP boundary');
}

// The early startup script owns exactly one fetch, of the contract's two URLs, with no Referer.
function withoutEarlyBootstrapFetch(source) {
    for (const pin of [
        "import { resolveBackendUrl } from './backendUrl.js';",
        "import { earlyBootstrapRequests, earlySlot } from './earlyBootstrapContract.js';",
        'resolveBackendUrl(window)',
        'if (slot[request.key]) return;',
    ]) {
        assert.ok(source.includes(pin), `Early bootstrap contract is missing: ${pin}`);
    }
    assert.doesNotMatch(source, /\/api\//, 'The early script takes its URLs from the shared contract');
    assert.doesNotMatch(source, /location\.(?:search|href|hash)|URLSearchParams|localStorage|sessionStorage|indexedDB|document\.cookie/,
        'The early script reads no query string and no storage');
    assert.equal(source.split(earlyBootstrapFetch).length - 1, 1, 'Expected exactly one approved early bootstrap fetch with manual redirects');
    const remainingSource = source.replace(earlyBootstrapFetch, '');
    assert.doesNotMatch(remainingSource, nativeFetchCall, 'The early script must not add native fetch calls');
    return remainingSource;
}

function nativeFetchViolations(sourceByFile) {
    const violations = [];
    for (const [file, source] of Object.entries(sourceByFile)) {
        if (file === httpBoundaryOwner) {
            assertBoundaryFetches(source);
            continue;
        }
        const checked = file === lazyLoaderOwner ? withoutMountedManifestFetch(source)
            : file === earlyBootstrapOwner ? withoutEarlyBootstrapFetch(source)
                : source;
        if (checked.includes('fetch(')) violations.push(file);
    }
    return violations;
}

function currentFrontendSources() {
    const sources = Object.fromEntries(listSourceFiles(frontendSrcPath).map(filePath => [relativeFile(filePath), readSource(filePath)]));
    sources[lazyLoaderOwner] = readOwnerSource([lazyLoaderOwner], { anchor: 'export function validateLazyViewManifest' });
    return sources;
}

test('native application API fetch is owned only by the shared HTTP boundary', () => {
    const sources = currentFrontendSources();
    assert.ok(sources[httpBoundaryOwner], 'Expected the shared HTTP boundary to exist');
    assert.ok(sources[earlyBootstrapOwner], 'Expected the early bootstrap script to exist');
    assert.deepEqual(nativeFetchViolations(sources), []);
});

test('native fetch classification rejects extra early bootstrap fetches, a third boundary fetch and fetches elsewhere', () => {
    const sources = currentFrontendSources();
    const early = sources[earlyBootstrapOwner];
    const boundary = sources[httpBoundaryOwner];
    assert.ok(early && boundary);
    const mutations = [
        { [earlyBootstrapOwner]: `${early}\n${earlyBootstrapFetch};` },
        { [earlyBootstrapOwner]: `${early}\nfetch('/unexpected');` },
        { [earlyBootstrapOwner]: early.replace(earlyBootstrapFetch, earlyBootstrapFetch.replace(", referrerPolicy: 'no-referrer'", '')) },
        { [earlyBootstrapOwner]: early.replace(earlyBootstrapFetch, earlyBootstrapFetch.replace("credentials: 'same-origin'", "credentials: 'include'")) },
        { [earlyBootstrapOwner]: `${early}\nconst query = window.location.search;` },
        { [earlyBootstrapOwner]: `${early}\nlocalStorage.getItem('jira_dashboard_ui_prefs_v1');` },
        { [earlyBootstrapOwner]: `${early}\nconst endpoint = '/api/sprints';` },
        { [earlyBootstrapOwner]: early.replace('resolveBackendUrl(window)', 'window.location.origin') },
        { [httpBoundaryOwner]: `${boundary}\nfetch('/unexpected');` },
        { [httpBoundaryOwner]: boundary.replace('export function getJson(', "function extraRead() { return fetch('/unexpected'); }\nexport function getJson(") },
        { [httpBoundaryOwner]: boundary.replace(bufferedResponseFetch, "response = await fetch(url, { ...options, redirect: 'manual' });") },
    ];
    for (const mutation of mutations) {
        assert.throws(() => nativeFetchViolations({ ...sources, ...mutation }), assert.AssertionError);
    }
    const otherFile = 'frontend/src/eng/earlyConfigProbe.js';
    assert.deepEqual(nativeFetchViolations({ ...sources, [otherFile]: "export const probe = () => fetch('/api/config');" }), [otherFile]);
    const registry = 'frontend/src/api/earlyBootstrapRegistry.js';
    assert.deepEqual(nativeFetchViolations({ ...sources, [registry]: `${sources[registry] || ''}\nfetch('/api/config');` }), [registry]);
});

test('static manifest fetch classification rejects extra fetches and changed asset contracts', () => {
    const source = readOwnerSource([lazyLoaderOwner], { anchor: 'export function createLazyViewLoader' });
    const mutations = [
        source + "\nfetch('/unexpected');",
        source + "\nfetch ('/unexpected');",
        source + `\n${mountedManifestFetch};`,
        source.replace(mountedManifestFetch, "fetch(manifestUrl.href, { cache: 'no-cache' })"),
        source.replace(mountedManifestFetch, "fetch(entryUrl.href, { cache: 'no-store' })"),
        source + "\nconst endpoint = '/api/example';",
        source.replace('lazy-views-${mountedBuildId}.json', 'lazy-views-latest.json'),
        source.replace('if (entryUrl.origin !== window.location.origin) throw createStaleBuildError();', ''),
        source.replace('manifest.schemaVersion !== 1 || manifest.buildId !== buildId', 'manifest.schemaVersion !== 1'),
    ];
    for (const mutatedSource of mutations) {
        assert.throws(() => withoutMountedManifestFetch(mutatedSource), assert.AssertionError);
    }
});

test('ENG startup uses cached task data unless the user explicitly refreshes', () => {
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    assert.ok(
        dashboardSource.includes('const pageLoadRefreshRef = useRef(false);'),
        'Initial ENG page load should not force refresh=true and bypass the server cache',
    );
    assert.ok(
        !dashboardSource.includes('const pageLoadRefreshRef = useRef(true);'),
        'Only explicit refresh actions should bypass the server cache',
    );
});

test('shared API HTTP helpers preserve current JSON error behavior', async () => {
    const { json } = loadHttpHelpers();

    await assert.rejects(
        () => json({ ok: false, status: 503 }, 'Test payload'),
        /Test payload error 503/
    );

    const payload = await json({
        ok: true,
        json: async () => ({ ok: true }),
    }, 'Test payload');
    assert.deepEqual(payload, { ok: true });
});

test('shared jsonOrStructuredError helper attaches status/code/loginUrl/recoveryUrl for structured errors', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();

    await assert.rejects(
        () => jsonOrStructuredError({
            ok: false,
            status: 401,
            json: async () => ({
                error: 'auth_required',
                message: 'Sign in required.',
                loginUrl: '/login?reason=session_expired',
            }),
        }, 'Issue transition'),
        (err) => {
            assert.equal(err.status, 401);
            assert.equal(err.code, 'auth_required');
            assert.equal(err.loginUrl, '/login?reason=session_expired');
            assert.equal(err.message, 'Authentication is required to continue.');
            return true;
        }
    );

    await assert.rejects(
        () => jsonOrStructuredError({
            ok: false,
            status: 400,
            json: async () => ({ error: 'too_many_issues' }),
        }, 'Issue transition'),
        (err) => {
            assert.equal(err.status, 400);
            assert.equal(err.code, 'too_many_issues');
            return true;
        }
    );

    const payload = await jsonOrStructuredError({
        ok: true,
        json: async () => ({ ok: true }),
    }, 'Issue transition');
    assert.deepEqual(payload, { ok: true });
});

test('shared API HTTP helpers preserve caller options and headers', async () => {
    const { getJson, postJson } = loadHttpHelpers();
    const originalFetch = global.fetch;
    const calls = [];
    global.fetch = async (url, options) => {
        calls.push({ url, options });
        return {
            ok: true,
            json: async () => ({ ok: true }),
        };
    };

    try {
        const getOptions = { cache: 'no-cache' };
        await getJson('/api/example', 'GET example', getOptions);
        assert.equal(calls[0].url, '/api/example');
        assert.deepEqual(calls[0].options, { ...getOptions, redirect: 'manual' });

        await postJson('/api/example', { id: 1 }, 'POST example', {
            cache: 'no-cache',
            headers: new Headers([['X-Trace-Id', 'trace-1']]),
        });

        assert.equal(calls[1].url, '/api/example');
        assert.equal(calls[1].options.cache, 'no-cache');
        assert.equal(calls[1].options.method, 'POST');
        assert.equal(calls[1].options.body, JSON.stringify({ id: 1 }));
        assert.equal(calls[1].options.headers.get('X-Trace-Id'), 'trace-1');
        assert.equal(calls[1].options.headers.get('Content-Type'), 'application/json');
    } finally {
        global.fetch = originalFetch;
    }
});

test('EPM API module owns endpoint construction without EPM compatibility wrappers', () => {
    const epmApiPath = path.join(frontendSrcPath, 'api', 'epmApi.js');
    const epmFetchPath = path.join(frontendSrcPath, 'epm', 'epmFetch.js');
    assert.ok(fs.existsSync(epmApiPath), 'Expected frontend/src/api/epmApi.js to exist');
    assert.ok(!fs.existsSync(epmFetchPath), 'Did not expect frontend/src/epm/epmFetch.js compatibility wrapper');

    const epmApiSource = readSource(epmApiPath);

    assert.ok(epmApiSource.includes("from './http.js'"), 'Expected EPM API module to use shared HTTP helpers');
    assert.ok(epmApiSource.includes('/api/epm/config'), 'Expected EPM config URL construction in epmApi.js');
    assert.ok(epmApiSource.includes('/api/epm/projects/${encodeURIComponent(projectId)}/rollup?${params.toString()}'), 'Expected project rollup URL construction in epmApi.js');
    assert.ok(epmApiSource.includes('/api/epm/projects/rollup/all?${params.toString()}'), 'Expected aggregate rollup URL construction in epmApi.js');
    assert.ok(epmApiSource.includes("fetchEpmConfigurationProjects(backendUrl, draftConfig, options = {})"), 'Expected configuration project wrapper in epmApi.js');
});

test('EPM configuration project refresh sends token-bound CSRF header', async () => {
    const { getJson, postJson } = loadHttpHelpers();
    const epmApi = loadApiModule('epmApi.js', [
        'fetchEpmConfigurationProjects',
    ], { getJson, postJson });

    await withMockFetch(async (calls) => {
        await epmApi.fetchEpmConfigurationProjects(
            'http://backend',
            { scope: { rootGoalKey: 'CRITE-1', subGoalKeys: ['CRITE-2'] } },
            { forceRefresh: true },
        );

        assert.equal(calls[0].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[0].options.cache, 'no-cache');
        assert.equal(calls[1].url, 'http://backend/api/epm/projects/configuration?refresh=true');
        assert.equal(calls[1].options.method, 'POST');
        assert.equal(calls[1].options.body, JSON.stringify({
            scope: { rootGoalKey: 'CRITE-1', subGoalKeys: ['CRITE-2'] },
        }));
        assert.equal(new Headers(calls[1].options.headers).get('X-CSRF-Token'), 'csrf-token');
        assertJsonHeader(calls[1].options);
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({ projects: [] });
    });
});

test('EPM config save wrapper sends only normalized private settings with token-bound CSRF', async () => {
    const { getJson, postJson } = loadHttpHelpers();
    const epmApi = loadApiModule('epmApi.js', [
        'saveEpmConfig',
    ], { getJson, postJson });

    await withMockFetch(async (calls) => {
        const payload = await epmApi.saveEpmConfig('http://backend', {
            version: 2,
            labelPrefix: 'rnd_project_*',
            scope: { rootGoalKey: 'CRITE-1', subGoalKeys: ['CRITE-2'] },
            issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story'] },
            projects: {
                'home-1': {
                    id: 'home-1',
                    homeProjectId: 'home-1',
                    name: 'Home Project',
                    label: 'rnd_project_home',
                    jiraLabel: 'legacy-home-label',
                },
                custom_1: {
                    id: 'custom_1',
                    homeProjectId: null,
                    name: 'Custom Project',
                    label: 'rnd_project_custom',
                    jiraLabel: 'legacy-custom-label',
                },
            },
            baseRevision: 41,
            userId: 'user-1',
            workspaceId: 'workspace-1',
            tab: 'archived',
            selectedSprint: '42',
        }, 99);

        assert.deepEqual(payload, { ok: true });
        assert.equal(calls[0].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[1].url, 'http://backend/api/epm/config');
        assert.equal(calls[1].options.method, 'POST');
        assert.deepEqual(JSON.parse(calls[1].options.body), {
            version: 2,
            labelPrefix: 'rnd_project_*',
            scope: { rootGoalKey: 'CRITE-1', subGoalKeys: ['CRITE-2'] },
            issueTypes: { initiative: ['Initiative'], epic: ['Epic'], leaf: ['Story'] },
            projects: {
                'home-1': {
                    id: 'home-1',
                    homeProjectId: 'home-1',
                    name: 'Home Project',
                    label: 'rnd_project_home',
                },
                custom_1: {
                    id: 'custom_1',
                    homeProjectId: null,
                    name: 'Custom Project',
                    label: 'rnd_project_custom',
                },
            },
        });
        assert.equal(new Headers(calls[1].options.headers).get('X-CSRF-Token'), 'csrf-token');
        assertJsonHeader(calls[1].options);
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({ ok: true });
    });
});

test('ENG API module owns ENG task, backlog, and dependency endpoint construction', () => {
    const engApiPath = path.join(frontendSrcPath, 'api', 'engApi.js');
    assert.ok(fs.existsSync(engApiPath), 'Expected frontend/src/api/engApi.js to exist');

    const engApiSource = readSource(engApiPath);
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    assert.ok(engApiSource.includes("from './http.js'"), 'Expected ENG API module to use shared HTTP helpers');
    assert.ok(engApiSource.includes('/api/tasks-with-team-name?${params.toString()}'), 'Expected task URL construction in engApi.js');
    assert.ok(engApiSource.includes('/api/backlog-epics?${params.toString()}'), 'Expected backlog epic URL construction in engApi.js');
    assert.ok(engApiSource.includes('/api/dependencies'), 'Expected dependency URL construction in engApi.js');
    assert.ok(engApiSource.includes('/api/eng/story-readiness?${params.toString()}'), 'Expected Story readiness URL construction in engApi.js');
    assert.ok(dashboardSource.includes("from './api/engApi.js'"), 'Expected dashboard to import ENG API wrappers');
});

test('capacity API module owns tracked capacity reads and writes instead of ENG API', () => {
    const capacityApiPath = path.join(frontendSrcPath, 'api', 'capacityApi.js');
    const engApiPath = path.join(frontendSrcPath, 'api', 'engApi.js');
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    assert.ok(fs.existsSync(capacityApiPath), 'Expected frontend/src/api/capacityApi.js to exist');
    const capacitySource = readSource(capacityApiPath);
    const engSource = readSource(engApiPath);

    assert.match(capacitySource, /import\s+\{\s*fetchCsrfToken\s*\}\s+from\s+'\.\/authApi\.js'/);
    assert.equal(capacitySource.includes('fetchMutationCsrfToken'), false);
    assert.equal(/new\s+Map\s*\(/.test(capacitySource), false);
    assert.equal(engSource.includes('fetchCapacity'), false);
    assert.equal(engSource.includes('/api/capacity'), false);
    assert.ok(dashboardSource.includes("from './api/capacityApi.js'"), 'Expected dashboard to import the capacity API wrapper');
});

test('capacity API preserves scoped GET encoding and tracks capacity reads', async () => {
    const calls = [];
    const capacityApi = loadApiModule('capacityApi.js', ['fetchCapacity'], {
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ capacity: [] });
        },
    });
    const signal = new AbortController().signal;

    const response = await capacityApi.fetchCapacity('http://backend', {
        sprintName: 'Sprint / A',
        teams: ['Team One', 'Team/Two'],
        signal,
    });

    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'jira_team_capacity');
    assert.deepEqual(calls[0].analyticsParams, {
        featureName: 'planning_capacity_edit',
        suppressAbortResult: true,
    });
    const requestUrl = new URL(calls[0].url);
    assert.equal(requestUrl.pathname, '/api/capacity');
    assert.equal(requestUrl.searchParams.get('sprint'), 'Sprint / A');
    assert.equal(requestUrl.searchParams.get('teams'), 'Team One,Team/Two');
    assert.ok(requestUrl.searchParams.get('t'));
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assertJsonHeader(calls[0].options);
});

test('capacity update requests one fresh CSRF token per write and sends only the supported body', async () => {
    const calls = [];
    let csrfCalls = 0;
    const capacityApi = loadApiModule('capacityApi.js', ['updateCapacity'], {
        fetchCsrfToken: async () => ({ csrfToken: `csrf-${++csrfCalls}` }),
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ capacity: 12 });
        },
    });
    const signal = new AbortController().signal;
    const payload = {
        sprintName: 'Sprint Alpha',
        teamName: 'Team Alpha',
        expectedCapacity: 8,
        capacity: 12,
        project: 'discarded-project',
        fieldId: 'discarded-field',
        jiraUrl: 'https://example.invalid/browse/CAP-1',
        analytics: { unsafe: true },
        arbitrary: 'discarded',
    };

    const [first, second] = await Promise.all([
        capacityApi.updateCapacity('http://backend', 'CAP/ 1', payload, { signal }),
        capacityApi.updateCapacity('http://backend', 'CAP/ 2', payload, { signal }),
    ]);

    assert.deepEqual(first, { capacity: 12 });
    assert.deepEqual(second, { capacity: 12 });
    assert.equal(csrfCalls, 2, 'each intentional write must independently fetch a one-time CSRF token');
    assert.equal(calls.length, 2);
    for (const [index, call] of calls.entries()) {
        assert.equal(call.apiSurface, 'jira_team_capacity');
        assert.deepEqual(call.analyticsParams, {
            featureName: 'planning_capacity_edit',
            suppressAbortResult: true,
        });
        assert.equal(new URL(call.url).pathname, index === 0 ? '/api/capacity/CAP%2F%201' : '/api/capacity/CAP%2F%202');
        assert.equal(call.options.method, 'PATCH');
        assert.equal(call.options.cache, 'no-cache');
        assert.equal(call.options.signal, signal);
        assertJsonHeader(call.options);
        assert.equal(new Headers(call.options.headers).get('X-Requested-With'), 'jira-execution-planner');
        assert.equal(new Headers(call.options.headers).get('X-CSRF-Token'), `csrf-${index + 1}`);
        assert.deepEqual(JSON.parse(call.options.body), {
            sprintName: 'Sprint Alpha',
            teamName: 'Team Alpha',
            expectedCapacity: 8,
            capacity: 12,
        });
    }
});

test('capacity update error preserves only recoverable fields and a safe conflict capacity', async () => {
    const capacityApi = loadApiModule('capacityApi.js', ['updateCapacity'], {
        fetchCsrfToken: async () => ({ csrfToken: 'csrf-token' }),
        trackedFetch: async () => ({
            ok: false,
            status: 409,
            json: async () => ({
                error: 'capacity_conflict',
                message: 'raw backend message must not reach the UI',
                loginUrl: '/auth/login',
                recoveryUrl: '/auth/recover',
                currentCapacity: 9,
                issueKey: 'CAP-1',
                teamName: 'Team Alpha',
                unexpected: 'discarded',
            }),
        }),
    });

    await assert.rejects(
        () => capacityApi.updateCapacity('http://backend', 'CAP-1', {
            sprintName: 'Sprint Alpha', teamName: 'Team Alpha', expectedCapacity: 8, capacity: 9,
        }),
        (error) => {
            assert.equal(error.message, 'capacity_conflict');
            assert.equal(error.status, 409);
            assert.equal(error.code, 'capacity_conflict');
            assert.equal(error.loginUrl, '/auth/login');
            assert.equal(error.recoveryUrl, '/auth/recover');
            assert.equal(error.currentCapacity, 9);
            assert.deepEqual(Object.keys(error).sort(), ['code', 'currentCapacity', 'loginUrl', 'recoveryUrl', 'status']);
            return true;
        },
    );
});

test('capacity update error discards arbitrary response fields and unsafe conflict capacities', async () => {
    const capacityApi = loadApiModule('capacityApi.js', ['updateCapacity'], {
        fetchCsrfToken: async () => ({ csrfToken: 'csrf-token' }),
        trackedFetch: async () => ({
            ok: false,
            status: 400,
            json: async () => ({ error: 'invalid_capacity', message: 'raw', currentCapacity: -1, token: 'secret' }),
        }),
    });

    await assert.rejects(
        () => capacityApi.updateCapacity('http://backend', 'CAP-1', {
            sprintName: 'Sprint Alpha', teamName: 'Team Alpha', expectedCapacity: 8, capacity: 9,
        }),
        (error) => {
            assert.equal(error.message, 'invalid_capacity');
            assert.equal(error.status, 400);
            assert.equal(error.code, 'invalid_capacity');
            assert.deepEqual(Object.keys(error).sort(), ['code', 'status']);
            return true;
        },
    );
});

test('ENG API wrapper builds story subtask request with tracked analytics surface', async () => {
    const calls = [];
    const engApi = loadApiModule('engApi.js', [
        'fetchStorySubtasks',
    ], {
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ subtasks: [] });
        },
    });

    await engApi.fetchStorySubtasks('http://backend', {
        parentKey: 'PROD-1',
        sprint: '42',
        refresh: true,
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'eng_subtasks');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng' });
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/issues/subtasks');
    assert.equal(url.searchParams.get('parentKey'), 'PROD-1');
    assert.equal(url.searchParams.get('sprint'), '42');
    assert.equal(url.searchParams.get('refresh'), 'true');
    assert.ok(url.searchParams.get('t'));
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.cache, 'no-cache');
    assertJsonHeader(calls[0].options);
});

test('settings config API module owns config request endpoint construction', () => {
    const configApiPath = path.join(frontendSrcPath, 'api', 'configApi.js');
    assert.ok(fs.existsSync(configApiPath), 'Expected frontend/src/api/configApi.js to exist');

    const configApiSource = readSource(configApiPath);
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    assert.ok(configApiSource.includes("from './http.js'"), 'Expected config API module to use shared HTTP helpers');
    assert.ok(configApiSource.includes('/api/config'), 'Expected app config URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/groups-config'), 'Expected groups config URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/groups-preferences'), 'Expected group preferences URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/me/onboarding'), 'Expected onboarding preference URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/projects/selected'), 'Expected selected projects URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/board-config'), 'Expected board config URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/capacity/config'), 'Expected capacity config URL construction in configApi.js');
    assert.ok(configApiSource.includes('/api/stats/priority-weights-config'), 'Expected priority weights URL construction in configApi.js');
    assert.ok(dashboardSource.includes("from './api/configApi.js'"), 'Expected dashboard to import config API wrappers');
});

test('Jira catalog API module owns Jira catalog request endpoint construction', () => {
    const jiraCatalogApiPath = path.join(frontendSrcPath, 'api', 'jiraCatalogApi.js');
    assert.ok(fs.existsSync(jiraCatalogApiPath), 'Expected frontend/src/api/jiraCatalogApi.js to exist');

    const jiraCatalogApiSource = readSource(jiraCatalogApiPath);
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    assert.ok(jiraCatalogApiSource.includes("from './http.js'"), 'Expected Jira catalog API module to use shared HTTP helpers');
    assert.ok(jiraCatalogApiSource.includes('/api/projects'), 'Expected project catalog URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/boards'), 'Expected board catalog URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/components'), 'Expected component search URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/epics/search'), 'Expected epic search URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/fields'), 'Expected fields URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/jira/labels'), 'Expected Jira labels URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/teams'), 'Expected teams catalog URL construction in jiraCatalogApi.js');
    assert.ok(jiraCatalogApiSource.includes('/api/team-catalog'), 'Expected team catalog URL construction in jiraCatalogApi.js');
    // The label and component/epic search wrappers moved with Team Groups into useTeamGroupSettings (ST3).
    const teamGroupHookSource = readSource(path.join(frontendSrcPath, 'settings', 'useTeamGroupSettings.js'));
    assert.ok(dashboardSource.includes('useTeamGroupSettings'), 'Expected dashboard to call the Team Groups hook that imports the Jira catalog wrappers');
    assert.ok(teamGroupHookSource.includes("from '../api/jiraCatalogApi.js'"), 'Expected the Team Groups hook to import Jira catalog API wrappers');
    assert.equal(teamGroupHookSource.split('...epicSearchScope(workCatalogScope)').length - 1, 2,
        'Expected both the Ad Hoc and Excluded epic searches to send the configuration scope a promoted workspace requires');
});

test('auth API module owns current-user connection endpoint construction', () => {
    const authApiPath = path.join(frontendSrcPath, 'api', 'authApi.js');
    const connectionsSettingsPath = path.join(frontendSrcPath, 'settings', 'UserConnectionsSettings.jsx');
    assert.ok(fs.existsSync(authApiPath), 'Expected frontend/src/api/authApi.js to exist');
    assert.ok(fs.existsSync(connectionsSettingsPath), 'Expected frontend/src/settings/UserConnectionsSettings.jsx to exist');

    const authApiSource = readSource(authApiPath);
    const connectionsSettingsSource = readSource(connectionsSettingsPath);
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    assert.ok(authApiSource.includes("from './http.js'"), 'Expected auth API module to use shared HTTP helpers');
    assert.ok(authApiSource.includes('/api/auth/csrf'), 'Expected CSRF token URL construction in authApi.js');
    assert.equal(connectionsSettingsSource.includes('authApi.js'), false, 'Connections settings reads no auth API: Home is read only through OAuth');
    assert.ok(dashboardSource.includes("from './settings/UserConnectionsSettings.jsx'"), 'Expected dashboard to import Connections settings');
    assert.ok(!dashboardSource.includes('/api/me/connections/home-token'), 'dashboard.jsx must not own Home token endpoint literals');
});

test('the user-owned Home API-token connection is gone from every frontend source file', () => {
    const files = [];
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.(jsx?|css|html)$/.test(entry.name)) files.push(full);
    });
    walk(frontendSrcPath);
    assert.ok(files.length > 50, 'the walk must see the frontend sources');
    const removed = /connections\/home-token|home_user_token_required|connectUrl|HomeTokenConnection|isActiveHomeTokenConnection|Atlassian API token|Jira Home write access|home-token-/;
    for (const file of files) assert.doesNotMatch(readSource(file), removed, path.relative(frontendSrcPath, file));
});

test('ENG API wrappers preserve task, backlog, dependency, and alert request details', async () => {
    const { getJson } = loadHttpHelpers();
    const engApi = loadApiModule('engApi.js', [
        'fetchMissingPlanningInfo',
        'fetchEngTasks',
        'fetchBacklogEpics',
        'fetchDependencies',
        'fetchExcludedCapacityStatsSource',
    ], { getJson });
    const signal = new AbortController().signal;

    await withMockFetch(async (calls) => {
        await engApi.fetchEngTasks('http://backend', {
            project: 'product',
            sprint: '123',
            sprintName: '2026Q3',
            groupId: 'group-a',
            teamIds: ['team-1', 'team-2'],
            teamLabels: ['team_alpha_label', 'team_beta_label'],
            refresh: true,
            purpose: 'alerts',
            epicKeys: ['EPM-1', 'EPM-1', 'EPM-2', ''],
            signal,
        });
        await engApi.fetchDependencies('http://backend', ['EPM-1', 'EPM-2'], { signal });
        await engApi.fetchMissingPlanningInfo('http://backend', {
            sprintId: 123,
            teamIds: ['team-1'],
            components: ['Comp A'],
            signal,
        });
        const backlogPayload = await engApi.fetchBacklogEpics('http://backend', {
            project: 'tech',
            teamIds: ['team-1'],
            signal,
        });
        await engApi.fetchExcludedCapacityStatsSource('http://backend', {
            sprintIds: ['101', '102'],
            teamIds: ['team-1'],
            signal,
        });

        const taskUrl = new URL(calls[0].url);
        assert.equal(taskUrl.pathname, '/api/tasks-with-team-name');
        assert.equal(taskUrl.searchParams.get('sprint'), '123');
        assert.equal(taskUrl.searchParams.get('sprintName'), '2026Q3');
        assert.equal(taskUrl.searchParams.get('team'), 'all');
        assert.equal(taskUrl.searchParams.get('project'), 'product');
        assert.equal(taskUrl.searchParams.get('groupId'), 'group-a');
        assert.equal(taskUrl.searchParams.get('refresh'), 'true');
        assert.equal(taskUrl.searchParams.get('teamIds'), 'team-1,team-2');
        assert.equal(taskUrl.searchParams.get('teamLabels'), 'team_alpha_label,team_beta_label');
        assert.equal(taskUrl.searchParams.get('purpose'), 'alerts');
        assert.equal(taskUrl.searchParams.get('epicKeys'), 'EPM-1,EPM-2');
        assert.ok(taskUrl.searchParams.get('t'), 'Expected task cache-busting timestamp');
        assert.equal(calls[0].options.method, 'GET');
        assert.equal(calls[0].options.cache, 'no-cache');
        assert.equal(calls[0].options.signal, signal);
        assertJsonHeader(calls[0].options);

        assert.equal(calls[1].url, 'http://backend/api/dependencies');
        assert.equal(calls[1].options.method, 'POST');
        assert.equal(calls[1].options.signal, signal);
        assert.equal(calls[1].options.body, JSON.stringify({ keys: ['EPM-1', 'EPM-2'] }));
        assertJsonHeader(calls[1].options);

        const missingUrl = new URL(calls[2].url);
        assert.equal(missingUrl.pathname, '/api/missing-info');
        assert.equal(missingUrl.searchParams.get('sprint'), '123');
        assert.equal(missingUrl.searchParams.get('teamIds'), 'team-1');
        assert.equal(missingUrl.searchParams.get('components'), 'Comp A');
        assert.ok(missingUrl.searchParams.get('t'), 'Expected missing-info cache-busting timestamp');
        assert.equal(calls[2].options.method, 'GET');
        assert.equal(calls[2].options.cache, 'no-cache');
        assert.equal(calls[2].options.signal, signal);
        assertJsonHeader(calls[2].options);

        const backlogUrl = new URL(calls[3].url);
        assert.equal(backlogUrl.pathname, '/api/backlog-epics');
        assert.equal(backlogUrl.searchParams.get('project'), 'tech');
        assert.equal(backlogUrl.searchParams.get('teamIds'), 'team-1');
        assert.ok(backlogUrl.searchParams.get('t'), 'Expected backlog cache-busting timestamp');
        assert.equal(calls[3].options.method, 'GET');
        assert.equal(calls[3].options.cache, 'no-cache');
        assert.equal(calls[3].options.signal, signal);
        assertJsonHeader(calls[3].options);
        assert.deepEqual(backlogPayload, { ok: true });

        const excludedUrl = new URL(calls[4].url);
        assert.equal(excludedUrl.pathname, '/api/stats/excluded-capacity-source');
        assert.equal(calls[4].options.method, 'POST');
        assert.equal(calls[4].options.cache, 'no-cache');
        assert.equal(calls[4].options.signal, signal);
        assert.deepEqual(JSON.parse(calls[4].options.body), {
            sprintIds: ['101', '102'],
            teamIds: ['team-1']
        });
        assertJsonHeader(calls[4].options);
        assert.equal(new Headers(calls[4].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    });
});

test('settings API wrappers preserve save body shapes and no-cache reads', async () => {
    const { getJson } = loadHttpHelpers();
    const configApi = loadApiModule('configApi.js', [
        'fetchAppConfig',
        'fetchBoardConfig',
        'saveGroupPreferences',
        'saveGroupsConfig',
        'savePriorityWeightsConfig',
        'saveSelectedProjects',
    ], { getJson });
    const groupsPayload = { version: 1, groups: [{ id: 'default' }], defaultGroupId: 'default' };
    const preferencesPayload = { visibleGroupIds: ['platform'], activeGroupId: 'platform' };
    const weights = [{ priority: 'High', weight: 2 }];
    const selected = [{ key: 'ABC', type: 'product' }];

    await withMockFetch(async (calls) => {
        const appConfig = await configApi.fetchAppConfig('http://backend');
        await configApi.fetchBoardConfig('http://backend');
        await configApi.saveGroupsConfig('http://backend', groupsPayload);
        await configApi.saveGroupPreferences('http://backend', preferencesPayload);
        await configApi.savePriorityWeightsConfig('http://backend', weights);
        await configApi.saveSelectedProjects('http://backend', selected);

        assert.deepEqual(appConfig, { ok: true });
        assert.equal(calls[0].url, 'http://backend/api/config?includeViewConfig=true');
        assert.deepEqual(calls[0].options, { redirect: 'manual' });

        assert.equal(calls[1].url, 'http://backend/api/board-config');
        assert.equal(calls[1].options.method, 'GET');
        assert.equal(calls[1].options.cache, 'no-cache');
        assertJsonHeader(calls[1].options);

        assert.equal(calls[2].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[3].url, 'http://backend/api/groups-config');
        assert.equal(calls[3].options.method, 'POST');
        assert.equal(calls[3].options.body, JSON.stringify(groupsPayload));
        assert.equal(new Headers(calls[3].options.headers).get('X-CSRF-Token'), 'csrf-token-2');
        assertJsonHeader(calls[3].options);

        assert.equal(calls[4].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[5].url, 'http://backend/api/groups-preferences');
        assert.equal(calls[5].options.method, 'POST');
        assert.equal(calls[5].options.body, JSON.stringify(preferencesPayload));
        assert.equal(new Headers(calls[5].options.headers).get('X-CSRF-Token'), 'csrf-token-4');
        assertJsonHeader(calls[5].options);

        assert.equal(calls[6].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[7].url, 'http://backend/api/stats/priority-weights-config');
        assert.equal(calls[7].options.method, 'POST');
        assert.equal(calls[7].options.body, JSON.stringify({ weights }));
        assert.equal(new Headers(calls[7].options.headers).get('X-CSRF-Token'), 'csrf-token-6');
        assertJsonHeader(calls[7].options);

        assert.equal(calls[8].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[9].url, 'http://backend/api/projects/selected');
        assert.equal(calls[9].options.method, 'POST');
        assert.equal(calls[9].options.body, JSON.stringify({ selected }));
        assert.equal(new Headers(calls[9].options.headers).get('X-CSRF-Token'), 'csrf-token-8');
        assertJsonHeader(calls[9].options);
    }, (url, _options, index) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: `csrf-token-${index}` });
        }
        return jsonResponse({ ok: true });
    });
});

test('group preferences save wrapper uses settings analytics metadata', async () => {
    const { getJson } = loadHttpHelpers();
    const trackedCalls = [];
    const configApi = loadApiModule('configApi.js', [
        'saveGroupPreferences',
    ], {
        getJson,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            trackedCalls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ ok: true });
        },
    });

    await withMockFetch(async () => {
        await configApi.saveGroupPreferences('http://backend', {
            visibleGroupIds: ['platform'],
            activeGroupId: 'platform',
        });
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({ ok: true });
    });

    assert.equal(trackedCalls.length, 1);
    assert.equal(trackedCalls[0].apiSurface, 'settings_save');
    assert.equal(trackedCalls[0].url, 'http://backend/api/groups-preferences');
    assert.deepEqual(trackedCalls[0].analyticsParams, { featureName: 'settings' });
    assert.equal(new Headers(trackedCalls[0].options.headers).get('X-CSRF-Token'), 'csrf-token');
    assertJsonHeader(trackedCalls[0].options);
});

test('onboarding preference save wrapper posts exactly one field with CSRF and safe errors', async () => {
    const { getJson, jsonOrStructuredError } = loadHttpHelpers();
    const trackedCalls = [];
    const configApi = loadApiModule('configApi.js', [
        'saveOnboardingPreference',
    ], {
        getJson,
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            trackedCalls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ onboardingDone: false });
        },
    });

    let payload;
    await withMockFetch(async () => {
        payload = await configApi.saveOnboardingPreference('http://backend', false);
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({ onboardingDone: false });
    });

    assert.deepEqual(payload, { onboardingDone: false });
    assert.equal(trackedCalls.length, 1);
    assert.equal(trackedCalls[0].apiSurface, 'settings_save');
    assert.equal(trackedCalls[0].url, 'http://backend/api/me/onboarding');
    assert.deepEqual(trackedCalls[0].analyticsParams, { featureName: 'settings' });
    assert.deepEqual(JSON.parse(trackedCalls[0].options.body), { onboardingDone: false });
    assert.equal(new Headers(trackedCalls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(trackedCalls[0].options.headers).get('X-CSRF-Token'), 'csrf-token');
    assertJsonHeader(trackedCalls[0].options);
});

test('onboarding preference save wrapper preserves structured auth recovery errors', async () => {
    const { getJson, jsonOrStructuredError } = loadHttpHelpers();
    const configApi = loadApiModule('configApi.js', [
        'saveOnboardingPreference',
    ], {
        getJson,
        jsonOrStructuredError,
        trackedFetch: async () => ({
            ok: false,
            status: 401,
            json: async () => ({
                error: 'auth_required',
                message: 'Sign in required.',
                loginUrl: '/login?reason=session_expired',
            }),
        }),
    });

    await withMockFetch(async () => {
        await assert.rejects(
            () => configApi.saveOnboardingPreference('http://backend', true),
            (error) => {
                assert.equal(error.status, 401);
                assert.equal(error.code, 'auth_required');
                assert.equal(error.loginUrl, '/login?reason=session_expired');
                return true;
            }
        );
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({});
    });
});

test('screen-scoped onboarding wrappers post exact CSRF request bodies', async () => {
    const { getJson, jsonOrStructuredError } = loadHttpHelpers();
    const trackedCalls = [];
    const configApi = loadApiModule('configApi.js', [
        'completeOnboardingModule',
        'resetOnboardingModules',
    ], {
        getJson,
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            trackedCalls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ completedOnboardingModules: [], onboardingDone: false });
        },
    });

    await withMockFetch(async () => {
        await configApi.completeOnboardingModule('http://backend', 'planning');
        await configApi.resetOnboardingModules('http://backend');
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({});
    });

    assert.equal(trackedCalls.length, 2);
    assert.deepEqual(
        trackedCalls.map(({ apiSurface, url, analyticsParams }) => ({ apiSurface, url, analyticsParams })),
        [
            {
                apiSurface: 'settings_save',
                url: 'http://backend/api/me/onboarding',
                analyticsParams: { featureName: 'settings' },
            },
            {
                apiSurface: 'settings_save',
                url: 'http://backend/api/me/onboarding',
                analyticsParams: { featureName: 'settings' },
            },
        ],
    );
    assert.deepEqual(JSON.parse(trackedCalls[0].options.body), { completedModule: 'planning' });
    assert.deepEqual(JSON.parse(trackedCalls[1].options.body), { onboardingDone: false });
    for (const { options } of trackedCalls) {
        assert.equal(new Headers(options.headers).get('X-Requested-With'), 'jira-execution-planner');
        assert.equal(new Headers(options.headers).get('X-CSRF-Token'), 'csrf-token');
        assertJsonHeader(options);
    }
});

test('screen-scoped onboarding wrappers preserve structured auth recovery errors', async () => {
    const { getJson, jsonOrStructuredError } = loadHttpHelpers();
    const configApi = loadApiModule('configApi.js', [
        'completeOnboardingModule',
        'resetOnboardingModules',
    ], {
        getJson,
        jsonOrStructuredError,
        trackedFetch: async () => ({
            ok: false,
            status: 401,
            json: async () => ({
                error: 'auth_required',
                message: 'Sign in required.',
                loginUrl: '/login?reason=session_expired',
            }),
        }),
    });

    await withMockFetch(async () => {
        for (const request of [
            () => configApi.completeOnboardingModule('http://backend', 'board'),
            () => configApi.resetOnboardingModules('http://backend'),
        ]) {
            await assert.rejects(request, (error) => {
                assert.equal(error.status, 401);
                assert.equal(error.code, 'auth_required');
                assert.equal(error.loginUrl, '/login?reason=session_expired');
                return true;
            });
        }
    }, (url) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: 'csrf-token' });
        }
        return jsonResponse({});
    });
});

test('dashboard onboarding writes use only the module-scoped CSRF wrappers', () => {
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    const onboardingSources = listSourceFiles(path.join(frontendSrcPath, 'onboarding'))
        .map(readSource)
        .join('\n');
    const integrationSource = `${dashboardSource}\n${onboardingSources}`;

    assert.match(
        dashboardSource,
        /completeOnboardingModule\s+as\s+requestCompleteOnboardingModule/,
        'Expected dashboard integration to import the module completion wrapper',
    );
    assert.match(
        dashboardSource,
        /resetOnboardingModules\s+as\s+requestResetOnboardingModules/,
        'Expected dashboard integration to import the module reset wrapper',
    );
    assert.match(integrationSource, /requestCompleteOnboardingModule\(\s*BACKEND_URL\s*,\s*moduleId\s*\)/);
    assert.match(integrationSource, /requestResetOnboardingModules\(\s*BACKEND_URL\s*\)/);
    assert.doesNotMatch(integrationSource, /requestSaveOnboardingPreference\(/);
    assert.doesNotMatch(integrationSource, /\/api\/me\/onboarding/);
    assert.doesNotMatch(integrationSource, /\/api\/groups-preferences/);
    assert.doesNotMatch(onboardingSources, /setFavoriteGroupDraft|saveGroupPreferences/);
    assert.doesNotMatch(onboardingSources, /fetchOnboarding|loadOnboarding|method:\s*['"]GET['"]/i);
});

test('excluded capacity stats source wrapper can request a backend refresh', async () => {
    const engApi = loadApiModule('engApi.js', [
        'fetchExcludedCapacityStatsSource',
    ]);

    await withMockFetch(async (calls) => {
        await engApi.fetchExcludedCapacityStatsSource('http://backend', {
            sprintIds: ['101'],
            teamIds: ['team-1'],
            groupId: 'department-a',
            refresh: true,
        });

        assert.equal(calls[0].url, 'http://backend/api/stats/excluded-capacity-source');
        assert.deepEqual(JSON.parse(calls[0].options.body), {
            sprintIds: ['101'],
            teamIds: ['team-1'],
            groupId: 'department-a',
            refresh: true,
        });
        assertJsonHeader(calls[0].options);
    });
});

test('Sprint catalog reads use only contract query parameters and preserve signals', async () => {
    const engApi = loadApiModule('engApi.js', ['fetchSprints']);
    const signal = new AbortController().signal;
    await withMockFetch(async (calls) => {
        await engApi.fetchSprints('http://backend', { signal });
        await engApi.fetchSprints('http://backend', { forceRefresh: true, signal });
        await engApi.fetchSprints('http://backend', {
            completionAttemptId: '11111111-1111-4111-8111-111111111111',
            catalogIdentity: 'sc1:catalog',
            signal,
        });
        const ordinaryUrl = new URL(calls[0].url);
        assert.equal(calls[0].url, 'http://backend/api/sprints');
        assert.equal(ordinaryUrl.search, '');
        assert.equal(calls[0].options.cache, 'no-cache');
        assert.equal(calls[0].options.signal, signal);

        const forcedUrl = new URL(calls[1].url);
        assert.deepEqual([...forcedUrl.searchParams], [['refresh', 'true']]);
        assert.equal(forcedUrl.searchParams.has('t'), false);
        assert.equal(calls[1].options.cache, 'no-cache');
        assert.equal(calls[1].options.signal, signal);

        const completionUrl = new URL(calls[2].url);
        assert.deepEqual([...completionUrl.searchParams], [
            ['completionAttemptId', '11111111-1111-4111-8111-111111111111'],
            ['catalogIdentity', 'sc1:catalog'],
        ]);
        assert.equal(completionUrl.searchParams.has('refresh'), false);
        assert.equal(completionUrl.searchParams.has('t'), false);
        assert.equal(calls[2].options.cache, 'no-cache');
        assert.equal(calls[2].options.signal, signal);
    });
});

test('Sprint forced refresh rejects completion parameters', () => {
    const engApi = loadApiModule('engApi.js', ['fetchSprints']);
    assert.throws(() => engApi.fetchSprints('http://backend', {
        forceRefresh: true,
        completionAttemptId: '11111111-1111-4111-8111-111111111111',
        catalogIdentity: 'sc1:catalog',
    }), /completion/i);
});

test('Sprint completion uses apiFetch global auth protection', async () => {
    const sentinel = new Error('global auth lock');
    let called = 0;
    const engApi = loadApiModule('engApi.js', ['fetchSprints'], {
        apiFetch: async () => { called += 1; throw sentinel; },
    });
    await assert.rejects(engApi.fetchSprints('http://backend', {
        completionAttemptId: '11111111-1111-4111-8111-111111111111',
        catalogIdentity: 'sc1:catalog',
    }), error => error === sentinel);
    assert.equal(called, 1);
});

test('config bootstrap preserves exact Sprint catalog source', async () => {
    const source = { backend: 'postgresql', identity: 'sc1:catalog', boardId: '17', browserContextId: 'bc1:browser' };
    const configApi = loadApiModule('configApi.js', ['fetchAppConfig', 'normalizeAppConfig'], {
        getJson: async () => ({ sprintCatalogSource: source }),
    });
    const result = await configApi.fetchAppConfig('http://backend');
    assert.strictEqual(result.sprintCatalogSource, source);
    assert.strictEqual(configApi.normalizeAppConfig({ sprintCatalogSource: source }).sprintCatalogSource, source);
});

test('Sprint and Team catalog lifecycle modules add no dataLayer event or analytics identifier', () => {
    for (const relativePath of [
        'dashboardRuntime.js',
        'api/jiraCatalogApi.js',
        'settings/teamAvailability.js',
        'settings/useTeamCatalogLifecycle.js',
    ]) {
        const source = readSource(path.join(frontendSrcPath, relativePath));
        assert.doesNotMatch(source, /\bdataLayer\b|event_name|event_type|featureName|pageName|workflow_action|track(?:Event|UserEvent|SettingsAction)/);
    }
});

test('dashboard Sprint authority subscribes global auth and guards manual work entry points', () => {
    const dashboard = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    assert.match(dashboard, /addEventListener\(AUTH_REQUIRED_EVENT,\s*handleAuthenticationRequired\)/);
    assert.match(dashboard, /handleAuthenticationRequired\s*=\s*\(\)\s*=>\s*sprintCatalogControllerRef\.current\.authLock\(\)/);
    const refreshStart = dashboard.indexOf('const refreshActiveViewFromJira = (');
    const refreshEnd = dashboard.indexOf('const manualRefreshDisabled', refreshStart);
    const refreshSource = dashboard.slice(refreshStart, refreshEnd);
    assert.ok(refreshSource.indexOf('if (!sprintCatalogReady)') < refreshSource.indexOf('loadMeasuredGroupTasks({ forceRefresh: true'));
});

test('dashboard Sprint authority reconciles slow config and fences every Board-affecting save attempt', () => {
    const dashboard = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    const saveHook = readSource(path.join(frontendSrcPath, 'settings', 'useSharedConfigSave.js'));
    assert.match(dashboard, /shouldReconcileSprintCatalogSource\([\s\S]*fetchBootstrapConfig\(BACKEND_URL\)[\s\S]*catalog_identity_changed/);
    const saveStart = saveHook.indexOf('const saveGroupsConfig = async');
    const firstEarlyReturn = saveHook.indexOf('if (!groupDraft)', saveStart);
    const invalidation = saveHook.indexOf("sprintCatalogControllerRef.current.invalidate('settings-save')", saveStart);
    assert.ok(saveStart >= 0 && firstEarlyReturn > saveStart);
    assert.ok(invalidation > saveStart && invalidation < firstEarlyReturn);
});

test('dashboard persists Sprint display cache only for a new accepted validation key', () => {
    const dashboard = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    assert.match(dashboard, /const validationKey = sprintCatalogValidationKey\(snapshot\)/);
    assert.match(dashboard, /validationKey !== sprintCatalogPersistedValidationRef\.current/);
    assert.doesNotMatch(dashboard, /status === ['"](?:refreshing|error|exhausted)['"][\s\S]{0,240}cachedAt:\s*Date\.now\(\)/);
});

test('app config wrapper gives private view EPM precedence and never promotes shared EPM', () => {
    const { getJson } = loadHttpHelpers();
    const configApi = loadApiModule('configApi.js', [
        'normalizeAppConfig',
    ], { getJson });

    const epm = { version: 2, projects: { 'home-1': { label: 'rnd_project_synthetic' } } };
    const sharedEpm = { version: 2, projects: {} };
    const normalized = configApi.normalizeAppConfig({
        sharedConfig: { epm: sharedEpm },
        viewConfig: {
            source: 'user_saved_view',
            workspaceId: 'workspace-1',
            viewConfigId: 'view-1',
            viewType: 'epm',
            view: { epm },
        },
    });

    assert.deepEqual(normalized.epm, epm);
    assert.equal(normalized.viewConfig.source, 'user_saved_view');

    const withLegacyEpm = configApi.normalizeAppConfig({
        epm: { version: 2, projects: {} },
        viewConfig: { view: { epm } },
    });
    assert.deepEqual(withLegacyEpm.epm, epm);

    const sharedOnly = configApi.normalizeAppConfig({ sharedConfig: { epm: sharedEpm } });
    assert.equal(sharedOnly.epm, undefined);
});

test('Jira catalog API wrappers preserve query params, cache flags, and abort signals', async () => {
    const { getJson } = loadHttpHelpers();
    const jiraCatalogApi = loadApiModule('jiraCatalogApi.js', [
        'fetchJiraLabels',
        'fetchAllTeams',
        'searchProjects',
        'fetchFields',
        'saveTeamCatalog',
    ], { getJson });
    const signal = new AbortController().signal;

    await withMockFetch(async (calls) => {
        const labelsPayload = await jiraCatalogApi.fetchJiraLabels('http://backend', {
            prefix: 'rnd_project_*',
            limit: 200,
        });
        await jiraCatalogApi.searchProjects('http://backend', { query: 'ABC Project', signal });
        await jiraCatalogApi.fetchAllTeams('http://backend', {
            sprint: '42/active',
            refresh: true,
            signal,
        });
        await jiraCatalogApi.fetchFields('http://backend', { projectKey: 'ABC DEF' });
        await jiraCatalogApi.saveTeamCatalog('http://backend', {
            catalog: { teams: [] },
            meta: { updatedAt: 'now' },
            merge: true,
        });

        assert.deepEqual(labelsPayload, { ok: true });
        const labelsUrl = new URL(calls[0].url);
        assert.equal(labelsUrl.pathname, '/api/jira/labels');
        assert.equal(labelsUrl.searchParams.get('prefix'), 'rnd_project_*');
        assert.equal(labelsUrl.searchParams.get('limit'), '200');
        assert.equal(calls[0].options.cache, 'no-cache');

        const searchUrl = new URL(calls[1].url);
        assert.equal(searchUrl.pathname, '/api/projects');
        assert.equal(searchUrl.searchParams.get('query'), 'ABC Project');
        assert.equal(searchUrl.searchParams.get('limit'), '25');
        assert.equal(calls[1].options.method, 'GET');
        assert.equal(calls[1].options.cache, 'no-cache');
        assert.equal(calls[1].options.signal, signal);
        assertJsonHeader(calls[1].options);

        const teamsUrl = new URL(calls[2].url);
        assert.equal(teamsUrl.pathname, '/api/teams');
        assert.equal(teamsUrl.searchParams.get('sprint'), '42/active');
        assert.equal(teamsUrl.searchParams.get('all'), 'true');
        assert.equal(teamsUrl.searchParams.get('refresh'), 'true');
        assert.equal(teamsUrl.searchParams.has('catalogIdentity'), false);
        assert.equal(teamsUrl.searchParams.has('_t'), false);
        assert.deepEqual([...teamsUrl.searchParams], [
            ['sprint', '42/active'],
            ['all', 'true'],
            ['refresh', 'true'],
        ]);
        assert.equal(calls[2].options.cache, 'no-cache');
        assert.equal(calls[2].options.signal, signal);

        const fieldsUrl = new URL(calls[3].url);
        assert.equal(fieldsUrl.pathname, '/api/fields');
        assert.equal(fieldsUrl.searchParams.get('project'), 'ABC DEF');
        assert.equal(calls[3].options.method, 'GET');
        assert.equal(calls[3].options.cache, 'no-cache');
        assertJsonHeader(calls[3].options);

        assert.equal(calls[4].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[5].url, 'http://backend/api/team-catalog');
        assert.equal(calls[5].options.method, 'POST');
        assert.equal(calls[5].options.body, JSON.stringify({
            catalog: { teams: [] },
            meta: { updatedAt: 'now' },
            merge: true,
        }));
        assert.equal(new Headers(calls[5].options.headers).get('X-CSRF-Token'), 'csrf-token-4');
        assertJsonHeader(calls[5].options);
    }, (url, _options, index) => {
        if (String(url).endsWith('/api/auth/csrf')) {
            return jsonResponse({ csrfToken: `csrf-token-${index}` });
        }
        return jsonResponse({ ok: true });
    });
});

test('Team catalog reads use only contract query parameters and preserve signals', async () => {
    const { getJson } = loadHttpHelpers();
    const jiraCatalogApi = loadApiModule('jiraCatalogApi.js', ['fetchAllTeams'], { getJson });
    const signal = new AbortController().signal;

    await withMockFetch(async (calls) => {
        await jiraCatalogApi.fetchAllTeams('http://backend', {
            sprint: '41',
            signal,
        });
        await jiraCatalogApi.fetchAllTeams('http://backend', {
            sprint: '42',
            refresh: true,
            signal,
        });
        await jiraCatalogApi.fetchAllTeams('http://backend', {
            sprint: '43',
            completionAttemptId: 'attempt/one',
            catalogIdentity: 'catalog identity',
            signal,
        });
        const ordinaryUrl = new URL(calls[0].url);
        assert.deepEqual([...ordinaryUrl.searchParams], [
            ['sprint', '41'],
            ['all', 'true'],
        ]);
        assert.equal(ordinaryUrl.searchParams.has('_t'), false);
        assert.equal(calls[0].options.cache, 'no-cache');
        assert.equal(calls[0].options.signal, signal);

        const forcedUrl = new URL(calls[1].url);
        assert.deepEqual([...forcedUrl.searchParams], [
            ['sprint', '42'],
            ['all', 'true'],
            ['refresh', 'true'],
        ]);
        assert.equal(forcedUrl.searchParams.has('_t'), false);
        assert.equal(calls[1].options.cache, 'no-cache');
        assert.equal(calls[1].options.signal, signal);

        const completionUrl = new URL(calls[2].url);
        assert.deepEqual([...completionUrl.searchParams], [
            ['sprint', '43'],
            ['all', 'true'],
            ['completionAttemptId', 'attempt/one'],
            ['catalogIdentity', 'catalog identity'],
        ]);
        assert.equal(completionUrl.searchParams.has('refresh'), false);
        assert.equal(completionUrl.searchParams.has('_t'), false);
        assert.equal(calls[2].options.cache, 'no-cache');
        assert.equal(calls[2].options.signal, signal);
        await assert.rejects(
            jiraCatalogApi.fetchAllTeams('http://backend', {
                sprint: '42',
                refresh: true,
                completionAttemptId: 'attempt-two',
                catalogIdentity: 'catalog-two',
            }),
            /completion/i,
        );
        await assert.rejects(
            jiraCatalogApi.fetchAllTeams('http://backend', {
                sprint: '42',
                completionAttemptId: 'attempt-without-identity',
            }),
            /identity/i,
        );
        assert.equal(calls.length, 3);
    });
});

test('auth API wrappers preserve status, refresh and CSRF request details', async () => {
    const { json, getJson, postJson } = loadHttpHelpers();
    const authApi = loadApiModule('authApi.js', [
        'fetchAuthStatus',
        'fetchCsrfToken',
        'refreshAuthSession',
    ], { json, getJson, postJson });
    assert.equal(Object.keys(authApi).sort().join(','), 'fetchAuthStatus,fetchCsrfToken,refreshAuthSession');

    await withMockFetch(async (calls) => {
        await authApi.fetchAuthStatus('http://backend');
        await authApi.refreshAuthSession('http://backend');
        await authApi.fetchCsrfToken('http://backend');

        assert.equal(calls[0].url, 'http://backend/api/auth/status');
        assert.equal(calls[0].options.cache, 'no-cache');

        assert.equal(calls[1].url, 'http://backend/api/auth/refresh');
        assert.equal(calls[1].options.method, 'POST');
        assert.equal(calls[1].options.credentials, 'same-origin');
        assert.equal(new Headers(calls[1].options.headers).get('X-Requested-With'), 'jira-execution-planner');

        assert.equal(calls[2].url, 'http://backend/api/auth/csrf');
        assert.equal(calls[2].options.cache, 'no-cache');
        assert.equal(calls.length, 3);
    }, () => jsonResponse({ csrfToken: 'csrf-token' }));
});

test('Scenario API module owns draft, realtime, and run endpoint construction', () => {
    const scenarioApiPath = path.join(frontendSrcPath, 'api', 'scenarioApi.js');
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    assert.ok(fs.existsSync(scenarioApiPath), 'Expected frontend/src/api/scenarioApi.js to exist');

    const scenarioApiSource = readSource(scenarioApiPath);

    assert.ok(scenarioApiSource.includes('/api/scenario/drafts?scope_key='), 'Expected draft load URL construction in scenarioApi.js');
    assert.ok(scenarioApiSource.includes('/api/scenario/drafts/${encodeURIComponent(draftId)}${path}'), 'Expected draft path construction in scenarioApi.js');
    assert.ok(scenarioApiSource.includes('/api/scenario/drafts'), 'Expected draft save URL construction in scenarioApi.js');
    assert.ok(scenarioApiSource.includes('/api/scenario'), 'Expected scenario run URL construction in scenarioApi.js');
    assert.ok(scenarioApiSource.includes("'X-CSRF-Token': csrfToken"), 'Expected scenario CSRF header in scenarioApi.js');
    const scenarioOwnerSource = readOwnerSource(['frontend/src/scenario'], { anchor: 'export function useScenarioRealtime(' });
    assert.ok(scenarioOwnerSource.includes("from '../api/scenarioApi.js'"), 'Expected Scenario owner hooks to import scenario API wrappers');
    assert.ok(dashboardSource.includes("from './scenario/useScenarioPlanner.js'"), 'Expected dashboard to import the Scenario planner');
    assert.equal(/(^|[^.])\/api\/scenario/.test(scenarioOwnerSource), false, 'Scenario owners (useScenarioPlanner/useScenarioDraft/useScenarioRealtime) must not own scenario endpoint literals');
    assert.equal(/(^|[^.])\/api\/scenario/.test(dashboardSource), false, 'dashboard.jsx must not own scenario endpoint literals');
});

test('Scenario API wrappers preserve request details and error payloads', async () => {
    const scenarioApi = loadApiModule('scenarioApi.js', [
        'buildScenarioDraftEventsStreamUrl',
        'fetchScenarioDraft',
        'fetchScenarioDraftVersion',
        'fetchScenarioRun',
        'pollScenarioDraftEvents',
        'postScenarioRealtimeJson',
        'reloadScenarioDraftFromJira',
        'rollbackScenarioDraft',
        'saveScenarioDraftVersion',
    ]);
    const signal = new AbortController().signal;

    await withMockFetch(async (calls) => {
        await scenarioApi.fetchScenarioDraft('http://backend', 'group::sprint', { signal });
        await scenarioApi.postScenarioRealtimeJson('http://backend', 'draft-1', '/locks', { action: 'acquire' }, { csrfToken: 'csrf-a' });
        await scenarioApi.pollScenarioDraftEvents('http://backend', 'draft-1', 7, { signal });
        await scenarioApi.saveScenarioDraftVersion('http://backend', { scope_key: 'group::sprint' }, { csrfToken: 'csrf-b' });
        await scenarioApi.fetchScenarioDraftVersion('http://backend', 'draft-1', 3, { signal });
        await scenarioApi.rollbackScenarioDraft('http://backend', 'draft-1', { targetVersionNumber: 2, baseDraftRevision: 5 }, { csrfToken: 'csrf-c', signal });
        await scenarioApi.reloadScenarioDraftFromJira('http://backend', 'draft-1', { baseDraftRevision: 6 }, { csrfToken: 'csrf-d', signal });
        await scenarioApi.fetchScenarioRun('http://backend', { filters: { sprint: '42' } }, { signal });
        const streamUrl = scenarioApi.buildScenarioDraftEventsStreamUrl('http://backend', 'draft-1', 8);

        assert.equal(new URL(calls[0].url).pathname, '/api/scenario/drafts');
        assert.equal(new URL(calls[0].url).searchParams.get('scope_key'), 'group::sprint');
        assert.equal(calls[0].options.cache, 'no-cache');
        assert.equal(calls[0].options.signal, signal);

        assert.equal(calls[1].url, 'http://backend/api/scenario/drafts/draft-1/locks');
        assert.equal(calls[1].options.method, 'POST');
        assert.equal(calls[1].options.body, JSON.stringify({ action: 'acquire' }));
        assert.equal(new Headers(calls[1].options.headers).get('X-CSRF-Token'), 'csrf-a');
        assertJsonHeader(calls[1].options);

        assert.equal(calls[2].url, 'http://backend/api/scenario/drafts/draft-1/events?since=7');
        assert.equal(calls[2].options.signal, signal);

        assert.equal(calls[3].url, 'http://backend/api/scenario/drafts');
        assert.equal(calls[3].options.method, 'POST');
        assert.equal(new Headers(calls[3].options.headers).get('X-CSRF-Token'), 'csrf-b');

        assert.equal(calls[4].url, 'http://backend/api/scenario/drafts/draft-1/versions/3');
        assert.equal(calls[4].options.signal, signal);

        assert.equal(calls[5].url, 'http://backend/api/scenario/drafts/draft-1/rollback');
        assert.equal(calls[5].options.method, 'POST');
        assert.equal(calls[5].options.signal, signal);
        assert.deepEqual(JSON.parse(calls[5].options.body), {
            targetVersionNumber: 2,
            baseDraftRevision: 5,
        });
        assert.equal(new Headers(calls[5].options.headers).get('X-CSRF-Token'), 'csrf-c');

        assert.equal(calls[6].url, 'http://backend/api/scenario/drafts/draft-1/reload-from-jira');
        assert.equal(calls[6].options.method, 'POST');
        assert.equal(new Headers(calls[6].options.headers).get('X-CSRF-Token'), 'csrf-d');

        assert.equal(calls[7].url, 'http://backend/api/scenario');
        assert.equal(calls[7].options.method, 'POST');
        assert.equal(calls[7].options.signal, signal);
        assert.deepEqual(JSON.parse(calls[7].options.body), { filters: { sprint: '42' } });
        assertJsonHeader(calls[7].options);
        assert.equal(new Headers(calls[7].options.headers).get('X-Requested-With'), 'jira-execution-planner');

        assert.equal(streamUrl, 'http://backend/api/scenario/drafts/draft-1/events/stream?since=8');
    });
});

test('Stats and issues API modules own dashboard stats and lookup endpoints', () => {
    const statsApiPath = path.join(frontendSrcPath, 'api', 'statsApi.js');
    const issuesApiPath = path.join(frontendSrcPath, 'api', 'issuesApi.js');
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    assert.ok(fs.existsSync(statsApiPath), 'Expected frontend/src/api/statsApi.js to exist');
    assert.ok(fs.existsSync(issuesApiPath), 'Expected frontend/src/api/issuesApi.js to exist');

    const statsApiSource = readSource(statsApiPath);
    const issuesApiSource = readSource(issuesApiPath);

    assert.ok(statsApiSource.includes('/api/stats/burnout'), 'Expected burnout URL construction in statsApi.js');
    assert.ok(statsApiSource.includes('/api/stats/epic-cohort'), 'Expected epic cohort URL construction in statsApi.js');
    assert.ok(statsApiSource.includes('/api/stats/project-track-phase-durations'), 'Expected Project Track phase URL construction in statsApi.js');
    assert.ok(issuesApiSource.includes('/api/issues/lookup?keys='), 'Expected issue lookup URL construction in issuesApi.js');
    const statsDataSource = readSource(path.join(frontendSrcPath, 'stats', 'useStatsData.js'));
    assert.ok(statsDataSource.includes("from '../api/statsApi.js'"), 'Expected Stats data owner to import stats API wrappers');
    assert.equal(/(^|[^.])\/api\/stats/.test(statsDataSource), false, 'Stats data owner must not own endpoint literals');
    assert.ok(dashboardSource.includes("from './api/issuesApi.js'"), 'Expected dashboard to import issue lookup API wrapper');
    assert.equal(/(^|[^.])\/api\/stats/.test(dashboardSource), false, 'dashboard.jsx must not own stats endpoint literals');
    assert.equal(/(^|[^.])\/api\/issues/.test(dashboardSource), false, 'dashboard.jsx must not own issue lookup endpoint literals');
});

test('Stats and issues API wrappers preserve request details', async () => {
    const statsApi = loadApiModule('statsApi.js', [
        'fetchBurnoutStats',
        'fetchEpicCohortStats',
        'fetchProjectTrackPhaseDurations',
    ]);
    const issuesApi = loadApiModule('issuesApi.js', [
        'fetchIssuesLookup',
    ]);
    const signal = new AbortController().signal;

    await withMockFetch(async (calls) => {
        await statsApi.fetchBurnoutStats('http://backend', {
            sprint: 'Sprint 1',
            teamIds: ['team-1'],
            issueKeys: ['ABC-1'],
            includePostSprintClosures: false,
        }, { signal });
        await statsApi.fetchEpicCohortStats('http://backend', {
            startQuarter: '2026 Q1',
            teamIds: ['team-1'],
            components: ['Comp A'],
            refresh: false,
        }, { signal });
        await statsApi.fetchProjectTrackPhaseDurations('http://backend', {
            epicKeys: ['EPIC-1'],
            refresh: true,
            signal,
        });
        await issuesApi.fetchIssuesLookup('http://backend', ['ABC-1', 'XYZ-2'], { signal });

        assert.equal(calls[0].url, 'http://backend/api/stats/burnout');
        assert.equal(calls[0].options.method, 'POST');
        assert.equal(calls[0].options.cache, 'no-cache');
        assert.equal(calls[0].options.signal, signal);
        assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
        assert.deepEqual(JSON.parse(calls[0].options.body), {
            sprint: 'Sprint 1',
            teamIds: ['team-1'],
            issueKeys: ['ABC-1'],
            includePostSprintClosures: false,
        });
        assertJsonHeader(calls[0].options);

        assert.equal(calls[1].url, 'http://backend/api/stats/epic-cohort');
        assert.equal(calls[1].options.method, 'POST');
        assert.equal(calls[1].options.cache, 'no-cache');
        assert.equal(calls[1].options.signal, signal);
        assert.deepEqual(JSON.parse(calls[1].options.body), {
            startQuarter: '2026 Q1',
            teamIds: ['team-1'],
            components: ['Comp A'],
            refresh: false,
        });
        assertJsonHeader(calls[1].options);

        assert.equal(calls[2].url, 'http://backend/api/stats/project-track-phase-durations');
        assert.equal(calls[2].options.method, 'POST');
        assert.equal(calls[2].options.cache, 'no-cache');
        assert.equal(calls[2].options.signal, signal);
        assert.deepEqual(JSON.parse(calls[2].options.body), {
            epicKeys: ['EPIC-1'],
            refresh: true,
        });
        assertJsonHeader(calls[2].options);

        const lookupUrl = new URL(calls[3].url);
        assert.equal(lookupUrl.pathname, '/api/issues/lookup');
        assert.equal(lookupUrl.searchParams.get('keys'), 'ABC-1,XYZ-2');
        assert.equal(calls[3].options.signal, signal);
    });
});

test('Jira issue transition API module owns transition options and write endpoint construction', () => {
    const jiraIssueApiPath = path.join(frontendSrcPath, 'api', 'jiraIssueApi.js');
    assert.ok(fs.existsSync(jiraIssueApiPath), 'Expected frontend/src/api/jiraIssueApi.js to exist');

    const jiraIssueApiSource = readSource(jiraIssueApiPath);

    assert.ok(jiraIssueApiSource.includes("from './http.js'"), 'Expected Jira issue transition API module to use shared HTTP helpers');
    assert.ok(jiraIssueApiSource.includes("from './authApi.js'"), 'Expected Jira issue transition API module to reuse the shared CSRF helper');
    assert.ok(jiraIssueApiSource.includes('/api/issues/transitions/options'), 'Expected transition options URL construction in jiraIssueApi.js');
    assert.ok(jiraIssueApiSource.includes('/api/issues/transitions'), 'Expected transition write URL construction in jiraIssueApi.js');
});

test('fetchIssueTransitionOptions posts issue keys with X-Requested-With and tracks the transitions surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'fetchIssueTransitionOptions',
    ], {
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ issues: [], targetStatuses: [] });
        },
    });
    const signal = new AbortController().signal;

    const payload = await jiraIssueApi.fetchIssueTransitionOptions('http://backend', ['PROD-1', 'PROD-2'], { signal });

    assert.deepEqual(payload, { issues: [], targetStatuses: [] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'jira_issue_transitions');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng_status_transitions' });
    assert.equal(calls[0].url, 'http://backend/api/issues/transitions/options');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.deepEqual(JSON.parse(calls[0].options.body), { issueKeys: ['PROD-1', 'PROD-2'] });
    assertJsonHeader(calls[0].options);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).has('X-CSRF-Token'), false);
});

test('transitionIssues fetches a CSRF token before posting the target status with tracked analytics surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'transitionIssues',
    ], {
        jsonOrStructuredError,
        fetchCsrfToken: async () => ({ csrfToken: 'csrf-token' }),
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ requested: 1, succeeded: 1, failed: 0, results: [] });
        },
    });
    const signal = new AbortController().signal;
    const requestPayload = { issueKeys: ['PROD-1'], targetStatus: 'Accepted' };

    const payload = await jiraIssueApi.transitionIssues('http://backend', requestPayload, { signal });

    assert.deepEqual(payload, { requested: 1, succeeded: 1, failed: 0, results: [] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'jira_issue_transitions');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng_status_transitions' });
    assert.equal(calls[0].url, 'http://backend/api/issues/transitions');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.deepEqual(JSON.parse(calls[0].options.body), requestPayload);
    assertJsonHeader(calls[0].options);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).get('X-CSRF-Token'), 'csrf-token');
});

test('fetchIssueTransitionOptions rejects with a structured auth_required error carrying status/code/loginUrl', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'fetchIssueTransitionOptions',
    ], {
        jsonOrStructuredError,
        trackedFetch: async () => ({
            ok: false,
            status: 401,
            json: async () => ({
                error: 'auth_required',
                message: 'Sign in required.',
                loginUrl: '/login?reason=session_expired',
            }),
        }),
    });

    await assert.rejects(
        () => jiraIssueApi.fetchIssueTransitionOptions('http://backend', ['PROD-1']),
        (err) => {
            assert.equal(err.status, 401);
            assert.equal(err.code, 'auth_required');
            assert.equal(err.loginUrl, '/login?reason=session_expired');
            return true;
        }
    );
});

test('transitionIssues rejects with a structured too_many_issues error carrying status/code', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'transitionIssues',
    ], {
        jsonOrStructuredError,
        fetchCsrfToken: async () => ({ csrfToken: 'csrf-token' }),
        trackedFetch: async () => ({
            ok: false,
            status: 400,
            json: async () => ({ error: 'too_many_issues' }),
        }),
    });

    await assert.rejects(
        () => jiraIssueApi.transitionIssues('http://backend', { issueKeys: ['PROD-1'], targetStatus: 'Accepted' }),
        (err) => {
            assert.equal(err.status, 400);
            assert.equal(err.code, 'too_many_issues');
            return true;
        }
    );
});

test('Jira issue transition API module owns priority and status catalog endpoint construction', () => {
    const jiraIssueApiPath = path.join(frontendSrcPath, 'api', 'jiraIssueApi.js');
    const jiraIssueApiSource = readSource(jiraIssueApiPath);

    assert.ok(jiraIssueApiSource.includes('/api/issues/priorities/options'), 'Expected priority options URL construction in jiraIssueApi.js');
    assert.ok(jiraIssueApiSource.includes('/api/issues/priorities'), 'Expected priority write URL construction in jiraIssueApi.js');
    assert.ok(jiraIssueApiSource.includes('/api/issues/statuses/catalog'), 'Expected status catalog URL construction in jiraIssueApi.js');
});

test('fetchIssuePriorityOptions sends X-Requested-With and tracks the jira_issue_priorities surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'fetchIssuePriorityOptions',
    ], {
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ priorities: [], source: 'jira' });
        },
    });
    const signal = new AbortController().signal;

    const payload = await jiraIssueApi.fetchIssuePriorityOptions('http://backend', { issueKey: 'PROD/1', signal });

    assert.deepEqual(payload, { priorities: [], source: 'jira' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'jira_issue_priorities');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng_priority_changes' });
    const optionsUrl = new URL(calls[0].url);
    assert.equal(optionsUrl.origin, 'http://backend');
    assert.equal(optionsUrl.pathname, '/api/issues/priorities/options');
    assert.equal(optionsUrl.searchParams.get('issueKey'), 'PROD/1');
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).has('X-CSRF-Token'), false);
});

test('updateIssuePriorities fetches a CSRF token before posting the target priority with tracked analytics surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'updateIssuePriorities',
    ], {
        jsonOrStructuredError,
        fetchCsrfToken: async () => ({ csrfToken: 'csrf-token' }),
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ requested: 1, succeeded: 1, failed: 0, results: [] });
        },
    });
    const signal = new AbortController().signal;
    const requestPayload = { issueKeys: ['PROD-1'], targetPriorityId: '3' };

    const payload = await jiraIssueApi.updateIssuePriorities('http://backend', requestPayload, { signal });

    assert.deepEqual(payload, { requested: 1, succeeded: 1, failed: 0, results: [] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'jira_issue_priorities');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng_priority_changes' });
    assert.equal(calls[0].url, 'http://backend/api/issues/priorities');
    assert.equal(calls[0].options.method, 'POST');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.deepEqual(JSON.parse(calls[0].options.body), requestPayload);
    assertJsonHeader(calls[0].options);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).get('X-CSRF-Token'), 'csrf-token');
});

test('concurrent Jira issue writes each fetch their own single-use CSRF token', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    let csrfCalls = 0;
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'transitionIssues',
        'updateIssuePriorities',
    ], {
        jsonOrStructuredError,
        fetchCsrfToken: async () => ({ csrfToken: `csrf-token-${++csrfCalls}` }),
        trackedFetch: async (apiSurface, url, options) => {
            calls.push({ apiSurface, url, options });
            return jsonResponse({ requested: 1, succeeded: 1, failed: 0, results: [] });
        },
    });

    await Promise.all([
        jiraIssueApi.transitionIssues('http://backend', { issueKeys: ['PROD-1'], targetStatus: 'In Progress' }),
        jiraIssueApi.updateIssuePriorities('http://backend', { issueKeys: ['PROD-2'], targetPriorityId: '3' }),
    ]);

    assert.equal(csrfCalls, 2, 'a single-use token must never be shared between simultaneous writes');
    assert.deepEqual(calls.map(call => new Headers(call.options.headers).get('X-CSRF-Token')).sort(),
        ['csrf-token-1', 'csrf-token-2']);
});

test('a failed CSRF read does not affect the next issue write', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    let csrfCalls = 0;
    const calls = [];
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', ['transitionIssues'], {
        jsonOrStructuredError,
        fetchCsrfToken: async () => {
            csrfCalls += 1;
            if (csrfCalls === 1) throw new Error('csrf unavailable');
            return { csrfToken: 'csrf-retry' };
        },
        trackedFetch: async (_apiSurface, url, options) => {
            calls.push({ url, options });
            return jsonResponse({ requested: 1, succeeded: 1, failed: 0, results: [] });
        },
    });

    await assert.rejects(() => jiraIssueApi.transitionIssues('http://backend', {
        issueKeys: ['PROD-1'],
        targetStatus: 'In Progress',
    }), /csrf unavailable/);
    await jiraIssueApi.transitionIssues('http://backend', {
        issueKeys: ['PROD-2'],
        targetStatus: 'Accepted',
    });

    assert.equal(csrfCalls, 2);
    assert.equal(calls.length, 1);
    assert.equal(new Headers(calls[0].options.headers).get('X-CSRF-Token'), 'csrf-retry');
});

test('fetchIssuePriorityOptions rejects with a structured auth_required error carrying status/code/loginUrl', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'fetchIssuePriorityOptions',
    ], {
        jsonOrStructuredError,
        trackedFetch: async () => ({
            ok: false,
            status: 401,
            json: async () => ({
                error: 'auth_required',
                message: 'Sign in required.',
                loginUrl: '/login?reason=session_expired',
            }),
        }),
    });

    await assert.rejects(
        () => jiraIssueApi.fetchIssuePriorityOptions('http://backend'),
        (err) => {
            assert.equal(err.status, 401);
            assert.equal(err.code, 'auth_required');
            assert.equal(err.loginUrl, '/login?reason=session_expired');
            return true;
        }
    );
});

test('fetchIssueStatusCatalog sends X-Requested-With and tracks the jira_issue_transitions surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const jiraIssueApi = loadApiModule('jiraIssueApi.js', [
        'fetchIssueStatusCatalog',
    ], {
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ statuses: [], source: 'jira' });
        },
    });
    const signal = new AbortController().signal;

    const payload = await jiraIssueApi.fetchIssueStatusCatalog('http://backend', { signal });

    assert.deepEqual(payload, { statuses: [], source: 'jira' });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'jira_issue_transitions');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng_status_transitions' });
    assert.equal(calls[0].url, 'http://backend/api/issues/statuses/catalog');
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).has('X-CSRF-Token'), false);
});

test('board config API module owns board statuses and epic description endpoint construction', () => {
    const boardConfigApiPath = path.join(frontendSrcPath, 'api', 'boardConfigApi.js');
    assert.ok(fs.existsSync(boardConfigApiPath), 'Expected frontend/src/api/boardConfigApi.js to exist');

    const boardConfigApiSource = readSource(boardConfigApiPath);

    assert.ok(boardConfigApiSource.includes("from './http.js'"), 'Expected board config API module to use shared HTTP helpers');
    assert.ok(boardConfigApiSource.includes('/api/issues/description'), 'Expected epic description URL construction in boardConfigApi.js');
    assert.ok(boardConfigApiSource.includes('/api/board-config/statuses'), 'Expected board statuses URL construction in boardConfigApi.js');
});

test('fetchEpicDescription builds a query string key and tracks the eng_issue_description surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const boardConfigApi = loadApiModule('boardConfigApi.js', [
        'fetchEpicDescription',
    ], {
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ key: 'PROD-1', html: '<p>Hi</p>', isEmpty: false });
        },
    });
    const signal = new AbortController().signal;

    const payload = await boardConfigApi.fetchEpicDescription('http://backend', { key: 'PROD-1', signal });

    assert.deepEqual(payload, { key: 'PROD-1', html: '<p>Hi</p>', isEmpty: false });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'eng_issue_description');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'eng_epic_description' });
    const url = new URL(calls[0].url);
    assert.equal(url.pathname, '/api/issues/description');
    assert.equal(url.searchParams.get('key'), 'PROD-1');
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).has('X-CSRF-Token'), false);
});

test('fetchBoardStatuses takes no parameters beyond the signal and tracks the board_config_statuses surface', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const calls = [];
    const boardConfigApi = loadApiModule('boardConfigApi.js', [
        'fetchBoardStatuses',
    ], {
        jsonOrStructuredError,
        trackedFetch: async (apiSurface, url, options, analyticsParams) => {
            calls.push({ apiSurface, url, options, analyticsParams });
            return jsonResponse({ boardId: '7', projectKey: 'PROJ', statuses: [{ id: '1', name: 'To Do' }] });
        },
    });
    const signal = new AbortController().signal;

    const payload = await boardConfigApi.fetchBoardStatuses('http://backend', { signal });

    assert.deepEqual(payload, { boardId: '7', projectKey: 'PROJ', statuses: [{ id: '1', name: 'To Do' }] });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiSurface, 'board_config_statuses');
    assert.deepEqual(calls[0].analyticsParams, { featureName: 'group_board_composer' });
    assert.equal(calls[0].url, 'http://backend/api/board-config/statuses');
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[0].options.cache, 'no-cache');
    assert.equal(calls[0].options.signal, signal);
    assert.equal(new Headers(calls[0].options.headers).get('X-Requested-With'), 'jira-execution-planner');
    assert.equal(new Headers(calls[0].options.headers).has('X-CSRF-Token'), false);
});

test('board config API wrappers reject structured errors with status/code', async () => {
    const { jsonOrStructuredError } = loadHttpHelpers();
    const boardConfigApi = loadApiModule('boardConfigApi.js', [
        'fetchEpicDescription',
        'fetchBoardStatuses',
    ], {
        jsonOrStructuredError,
        trackedFetch: async () => ({
            ok: false,
            status: 404,
            json: async () => ({ error: 'issue_not_found' }),
        }),
    });

    await assert.rejects(
        () => boardConfigApi.fetchEpicDescription('http://backend', { key: 'PROD-404' }),
        (err) => {
            assert.equal(err.status, 404);
            assert.equal(err.code, 'issue_not_found');
            return true;
        }
    );
    await assert.rejects(
        () => boardConfigApi.fetchBoardStatuses('http://backend'),
        (err) => {
            assert.equal(err.status, 404);
            return true;
        }
    );
});

test('Board drag resolution gets category metadata from the issue-status catalog, not the composer catalog', () => {
    const source = readSource(path.join(frontendSrcPath, 'eng', 'EngBoardView.jsx'));
    assert.ok(source.includes("import { fetchIssueStatusCatalog } from '../api/jiraIssueApi.js';"));
    assert.ok(source.includes('fetchIssueStatusCatalog(backendUrl)'));
    assert.ok(!source.includes('loadBoardStatusCatalog'));
});

test('auth refresh contract module defines exactly the shared refresh constants and stays side-effect-free', () => {
    const contractPath = path.join(frontendSrcPath, 'api', 'authRefreshContract.js');
    assert.ok(fs.existsSync(contractPath), 'Expected frontend/src/api/authRefreshContract.js to exist');

    const source = readSource(contractPath);

    assert.ok(source.includes('AUTH_REFRESH_THROTTLE_MS'), 'Expected AUTH_REFRESH_THROTTLE_MS constant');
    assert.ok(source.includes('LONG_ABSENCE_MS'), 'Expected LONG_ABSENCE_MS constant');
    assert.ok(source.includes('AUTH_REFRESH_SHARED_STORAGE_KEY'), 'Expected AUTH_REFRESH_SHARED_STORAGE_KEY constant');
    assert.ok(source.includes('AUTH_LONG_ABSENCE_EVENT'), 'Expected AUTH_LONG_ABSENCE_EVENT constant');
    assert.ok(source.includes('AUTH_SESSION_REFRESH_EVENT'), 'Expected AUTH_SESSION_REFRESH_EVENT constant');
    assert.ok(source.includes("AUTH_FOCUS_REFRESH_STATE_EVENT = 'jep:auth-focus-refresh-state'"), 'Expected additive auth activity event');
    assert.ok(source.includes('CONNECTION_UNAVAILABLE_EVENT'), 'Expected connection recovery ownership event');
    assert.ok(source.includes('CONNECTION_AVAILABLE_EVENT'), 'Expected connection recovery release event');
    assert.ok(source.includes("'jep.auth.lastRefreshAt'"), 'Expected the exact shared storage key literal');
    assert.ok(source.includes("'jep:auth-long-absence-return'"), 'Expected the exact long-absence event name literal');
    assert.ok(source.includes("'jep:auth-session-refreshed'"), 'Expected the exact auth-session refresh event name literal');
    assert.ok(source.includes("'jep:connection-unavailable'"), 'Expected the exact connection unavailable event name literal');
    assert.ok(source.includes("'jep:connection-available'"), 'Expected the exact connection available event name literal');

    ['fetch', 'addEventListener', 'localStorage'].forEach((token) => {
        assert.ok(!source.includes(token), `Expected authRefreshContract.js to stay side-effect-free (found "${token}")`);
    });
});

test('auth focus refresh module imports the shared contract and keeps the refresh-only long-absence design', () => {
    const authFocusRefreshPath = path.join(frontendSrcPath, 'api', 'authFocusRefresh.js');
    assert.ok(fs.existsSync(authFocusRefreshPath), 'Expected frontend/src/api/authFocusRefresh.js to exist');

    const source = readSource(authFocusRefreshPath);

    assert.ok(source.includes("from './authRefreshContract"), 'Expected authFocusRefresh.js to import the shared contract constants');
    assert.ok(source.includes("'X-Requested-With': 'jira-execution-planner'"), 'Expected the existing auth refresh request header to be preserved');
    assert.ok(source.includes("method: 'POST'"), 'Expected the auth refresh POST method to be preserved');
    assert.ok(source.includes('connectionUnavailable'), 'Expected connection recovery to suppress auth focus refresh');
    assert.ok(source.includes('CONNECTION_UNAVAILABLE_EVENT'), 'Expected the unavailable ownership event listener');
    assert.ok(source.includes('CONNECTION_AVAILABLE_EVENT'), 'Expected the available release event listener');

    ['location.reload', 'setInterval', 'setTimeout', 'sessionStorage', 'BroadcastChannel'].forEach((token) => {
        assert.ok(!source.includes(token), `authFocusRefresh.js must not reintroduce "${token}"`);
    });
});

test('dashboard delegates return events to the freshness hook and does not import the auth focus refresh shell', () => {
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));

    const hookSource = readSource(path.join(frontendSrcPath, 'useDashboardFreshness.js'));
    const listenerSource = readSource(path.join(frontendSrcPath, 'dashboardFreshnessListeners.js'));
    assert.ok(hookSource.includes('installFreshnessListeners('), 'Mounted hook must own lifecycle listener installation');
    assert.ok(listenerSource.includes('AUTH_LONG_ABSENCE_EVENT'), 'Replacement lifecycle owner must consume the contract event');
    assert.ok(listenerSource.includes("listen(win, AUTH_LONG_ABSENCE_EVENT"), 'Replacement must register the actual return listener');
    assert.ok(!dashboardSource.includes('AUTH_LONG_ABSENCE_EVENT'), 'App must not register a competing return scheduler');
    assert.ok(!dashboardSource.includes('longAbsenceRefreshRef'), 'Legacy refresh ref must be removed');
    assert.ok(dashboardSource.indexOf('const freshness = useDashboardFreshness(') > -1 && dashboardSource.indexOf('const freshness = useDashboardFreshness(') < dashboardSource.indexOf('const stats = useStatsState('), 'Freshness hook must be installed before Stats hooks');
    assert.ok(dashboardSource.includes("if (operator) freshness.supersedeManual({ scope: 'all' })"), 'Explicit operator refresh must supersede automatic work');
    assert.ok(!dashboardSource.includes('authFocusRefresh'), 'dashboard.jsx must not import the self-installing auth focus refresh shell');
});

test('connection Retry uses an exact config probe and hard reload instead of the loader fan-out', () => {
    const dashboardSource = readSource(path.join(frontendSrcPath, 'dashboard.jsx'));
    const recoverySource = readSource(path.join(frontendSrcPath, 'api', 'useConnectionRecovery.js'));

    assert.ok(recoverySource.includes("fetchAppConfig(backendUrl, { cache: 'no-cache', signal: probe.signal })"));
    assert.ok(recoverySource.includes('probe.abort(), CONNECTION_PROBE_TIMEOUT_MS'), 'Expected the Retry probe to be bounded');
    assert.ok(recoverySource.includes('window.location.reload()'));
    assert.ok(recoverySource.includes('writeConnectionRecoveryState'));
    assert.ok(recoverySource.includes('markConnectionRecoveryAttempt'));
    assert.ok(!dashboardSource.includes('const retryServerConnection = () => {'));
});

test('capsule restore cannot release an outage reported after the recovery reload', () => {
    const recoverySource = readSource(path.join(frontendSrcPath, 'api', 'useConnectionRecovery.js'));

    assert.match(recoverySource, /const releaseRestoredOwnership = React\.useCallback\(\(nextStatus = 'idle'\) => \{\s*if \(unavailableRef\.current\) \{\s*if \(statusRef\.current === 'restoring' && !reloadStartedRef\.current\) \{\s*setStatusTracked\('unavailable'\);\s*queuePerimeterRecovery\(\);\s*\}\s*return;\s*\}\s*releaseOwnership\(nextStatus\);/);
    assert.ok(recoverySource.includes('releaseOwnership: releaseRestoredOwnership,'), 'Capsule consumers must receive the outage-guarded release');
});

test('CSRF tokens come only from authApi with X-Requested-With and are never cached or shared', () => {
    const authApi = readSource(path.join(frontendSrcPath, 'api', 'authApi.js'));
    assert.match(authApi, /export const fetchCsrfToken = \(backendUrl\) =>\s*getJson\(`\$\{backendUrl\}\/api\/auth\/csrf`, 'CSRF token', \{[^}]*headers: \{ 'X-Requested-With': 'jira-execution-planner' \}/);
    const offenders = [];
    for (const file of listSourceFiles(frontendSrcPath)) {
        const relative = path.relative(frontendSrcPath, file);
        const source = readSource(file);
        if (relative !== path.join('api', 'authApi.js') && source.includes('/api/auth/csrf')) offenders.push(`${relative}: builds the CSRF URL`);
        if (/fetchMutationCsrfToken|csrfTokenRequests|CsrfRef\b|\bcsrf\.token\b|\{\s*csrf\s*\}/.test(source)) offenders.push(`${relative}: caches or shares a CSRF token`);
    }
    assert.deepEqual(offenders, []);
});
