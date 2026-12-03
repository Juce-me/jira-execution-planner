const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
const { test, expect } = require('@playwright/test');

const repoRoot = path.join(__dirname, '..', '..');
const appBaseUrl = process.env.JEP_TEST_BASE_URL || 'http://127.0.0.1:5050';
const harnessUrl = `${appBaseUrl}/department-editor-harness`;
const mockupFile = path.join(repoRoot, 'assets', 'mockups', 'department-editor-clarity.html');
const screenshotDir = path.join(repoRoot, 'tmp', 'department-editor-clarity');

// Desktop only (design 1a "Fit"): the editor pane may be no taller than today's at both sizes.
const VIEWPORTS = [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
];

let harnessJs;
let dashboardCss;
let fixture;

// The real component under the real modal shell (tests/ui/department_editor_harness.jsx), the real
// stylesheet bundle and the reference props. The page is served by a Playwright route, so no app
// server is needed. The harness keeps the production `.group-modal` height, min(86vh, 720px),
// so `.group-pane-right` scrolls exactly as in the app.
test.beforeAll(async () => {
    fs.mkdirSync(screenshotDir, { recursive: true });
    harnessJs = esbuild.buildSync({
        entryPoints: [path.join(__dirname, 'department_editor_harness.jsx')],
        bundle: true,
        write: false,
        format: 'iife',
        define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    dashboardCss = esbuild.buildSync({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'styles', 'dashboard.css')],
        bundle: true,
        write: false,
    }).outputFiles[0].text;
    fixture = await import('../fixtures/departmentEditorReference.mjs');
});

// Screenshots must not catch a CSS transition mid-flight.
const settle = 'html *, html *::before, html *::after { animation: none !important; transition: none !important; }';

function harnessHtml(overridesJs = '{}') {
    return '<!doctype html><html><head><meta charset="utf-8">'
        + `<style>${dashboardCss}</style><style>${settle}</style></head>`
        + '<body><div id="harness-root"></div>'
        + `<script>window.__departmentEditorHarnessOverrides = ${overridesJs};</script>`
        + `<script>${harnessJs}</script></body></html>`;
}

// The app and the mockup both name Google Fonts; neither is fetched here, so both are measured with
// the same fallback faces and the numbers compare like for like.
async function blockFonts(page) {
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
}

async function openHarness(page, viewport) {
    await blockFonts(page);
    await page.route(harnessUrl, (route) => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: harnessHtml(),
    }));
    await page.setViewportSize(viewport);
    await page.goto(harnessUrl);
    await page.waitForSelector('.group-editor');
}

async function openMockup(page, viewport, hash = '') {
    await blockFonts(page);
    await page.setViewportSize(viewport);
    await page.goto(pathToFileURL(mockupFile).href + hash);
    await page.addStyleTag({ content: settle });
    await page.waitForSelector('.group-editor');
}

async function paneMetrics(page) {
    return page.$eval('.group-pane-right', (pane) => ({
        scrollHeight: pane.scrollHeight,
        clientHeight: pane.clientHeight,
        scrollWidth: pane.scrollWidth,
        clientWidth: pane.clientWidth,
    }));
}

// A second capture with the modal grown to its content, so the operator sees the whole pane rather
// than one modal-height slice of it. Taken after every measurement, so the numbers stay production.
async function captureFullPane(page, name) {
    await page.addStyleTag({
        content: '.group-modal { height: auto; max-height: none; overflow: visible; }'
            + ' .group-modal-content, .group-modal-content > [role="tabpanel"], .group-pane-right { overflow: visible; }',
    });
    await page.locator('.group-modal').screenshot({ path: path.join(screenshotDir, name) });
}

test.describe('Department editor fit', () => {
    test('pane scroll height is no taller than the recorded baseline at 1440x900 and 1280x720', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const metrics = await paneMetrics(page);
            const baseline = fixture.BASELINE_PANE_SCROLL_HEIGHT[viewport.width];
            // eslint-disable-next-line no-console
            console.log(`today ${viewport.width}x${viewport.height}: pane scrollHeight=${metrics.scrollHeight} clientHeight=${metrics.clientHeight} (baseline ${baseline})`);
            await page.locator('.group-modal').screenshot({
                path: path.join(screenshotDir, `before-${viewport.width}x${viewport.height}.png`),
            });
            await captureFullPane(page, `before-full-${viewport.width}x${viewport.height}.png`);
            expect(metrics.scrollHeight).toBeLessThanOrEqual(baseline);
            await page.close();
        }
    });

    test('mockup pane is no taller than the recorded baseline and does not scroll sideways', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openMockup(page, viewport);
            const metrics = await paneMetrics(page);
            const baseline = fixture.BASELINE_PANE_SCROLL_HEIGHT[viewport.width];
            // eslint-disable-next-line no-console
            console.log(`mockup ${viewport.width}x${viewport.height}: pane scrollHeight=${metrics.scrollHeight} clientHeight=${metrics.clientHeight} (baseline ${baseline})`);
            await page.locator('.group-modal').screenshot({
                path: path.join(screenshotDir, `mockup-${viewport.width}x${viewport.height}.png`),
            });
            expect(metrics.scrollHeight).toBeLessThanOrEqual(baseline);
            await captureFullPane(page, `mockup-full-${viewport.width}x${viewport.height}.png`);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('mockup wraps a 120-character Component and Allocation value inside the editor', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openMockup(page, viewport, '#long-chip');
            const chips = await page.$$eval('[data-long-chip] .team-name', (names) => names.map((name) => {
                const chip = name.closest('.selected-team-chip').getBoundingClientRect();
                const editor = name.closest('.group-editor').getBoundingClientRect();
                return {
                    length: name.textContent.length,
                    clipped: name.scrollWidth > name.clientWidth,
                    chipRight: chip.right,
                    editorRight: editor.right,
                };
            }));
            expect(chips).toHaveLength(2);
            for (const chip of chips) {
                expect(chip.length).toBe(120);
                expect(chip.clipped).toBe(false);
                expect(chip.chipRight).toBeLessThanOrEqual(chip.editorRight);
            }
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.locator('.group-modal').screenshot({
                path: path.join(screenshotDir, `mockup-long-chip-${viewport.width}x${viewport.height}.png`),
            });
            await captureFullPane(page, `mockup-long-chip-full-${viewport.width}x${viewport.height}.png`);
            await page.close();
        }
    });
});
