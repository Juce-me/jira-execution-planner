// Entry to the Scenario surface (EPM view, Projects | Scenario switch) for specs that bring their own /api fixture.
// Scenario is no longer an ENG mode: such a spec adds `epmScenarioConfig` to its /api/config body, saves
// `selectedView: 'epm'` in its UI prefs, calls `routeEpmScenarioAccess(page)` after its own /api routes, and clicks the
// Scenario radio of the EPM surface control.

const epmScenarioConfig = { epmViewEnabled: true, epmHomeReadAvailable: true };

// Registered after the spec's own `**/api/**` route, so it takes precedence for /api/epm/** only.
// `unavailable()` true makes the EPM project reads fail like a stopped server (the trigger of a connection outage on the EPM view).
async function routeEpmScenarioAccess(page, { unavailable = () => false } = {}) {
    await page.route('**/api/epm/**', route => {
        const { pathname } = new URL(route.request().url());
        if (unavailable() && pathname.startsWith('/api/epm/projects')) return route.abort('connectionrefused');
        const json = body => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
        if (pathname === '/api/epm/access') return json({ state: 'available', epmHomeReadAvailable: true });
        if (pathname === '/api/epm/projects') return json({ projects: [] });
        if (pathname === '/api/epm/projects/configuration') return json({ projects: [], homeProjectCount: 0, cacheHit: false });
        if (pathname === '/api/epm/projects/rollup/all') return json({ projects: [], duplicates: {}, truncated: false, fallback: true });
        if (pathname === '/api/epm/scope') return json({ cloudId: 'synthetic-cloud', error: '' });
        if (pathname === '/api/epm/goals') return json({ goals: [], error: '' });
        return json({});
    });
}

const epmSurfaceControl = page => page.locator('.view-filters .eng-mode-control');

module.exports = { epmScenarioConfig, routeEpmScenarioAccess, epmSurfaceControl };
