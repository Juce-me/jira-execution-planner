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

// Task 2 styles. No editor section renders an `is-wrapping` chip until Tasks 4 and 5, so these cases
// inject chip and section markup into the mounted editor and assert the stylesheet alone; the real
// chips are asserted in the section tasks.
const LONG_VALUE = 'Component-'.repeat(12);

async function injectLongChips(page) {
    await page.evaluate((value) => {
        const editor = document.querySelector('.group-editor');
        const list = document.createElement('div');
        list.className = 'selected-teams-list';
        list.setAttribute('data-test-wrapping-chips', '');
        for (let index = 0; index < 2; index += 1) {
            const chip = document.createElement('span');
            chip.className = 'selected-team-chip is-wrapping';
            const name = document.createElement('span');
            name.className = 'team-name';
            name.textContent = value;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'remove-btn';
            remove.textContent = 'x';
            chip.append(name, remove);
            list.append(chip);
        }
        editor.append(list);
    }, LONG_VALUE);
}

test.describe('Department editor styles', () => {
    test('wrapping chip wraps a 120-character value inside the editor with the shared radius', async ({ context }) => {
        expect(LONG_VALUE).toHaveLength(120);
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            await injectLongChips(page);
            const chips = await page.$$eval('[data-test-wrapping-chips] .selected-team-chip', (nodes) => nodes.map((chip) => {
                const name = chip.querySelector('.team-name');
                const editor = chip.closest('.group-editor').getBoundingClientRect();
                const box = chip.getBoundingClientRect();
                const style = getComputedStyle(chip);
                return {
                    clipped: name.scrollWidth > name.clientWidth,
                    nameWhiteSpace: getComputedStyle(name).whiteSpace,
                    nameOverflowWrap: getComputedStyle(name).overflowWrap,
                    chipWhiteSpace: style.whiteSpace,
                    chipRight: box.right,
                    editorRight: editor.right,
                    nameHeight: name.getBoundingClientRect().height,
                    radius: style.borderTopLeftRadius,
                };
            }));
            expect(chips).toHaveLength(2);
            for (const chip of chips) {
                expect(chip.clipped, 'team-name scrollWidth fits clientWidth').toBe(false);
                expect(chip.nameWhiteSpace).toBe('normal');
                expect(chip.nameOverflowWrap).toBe('anywhere');
                expect(chip.chipWhiteSpace).toBe('normal');
                expect(chip.chipRight).toBeLessThanOrEqual(chip.editorRight);
                expect(chip.nameHeight, 'the value wraps onto more than one line').toBeGreaterThan(20);
                expect(parseFloat(chip.radius), 'rounded rectangle, not a 999px pill').toBeLessThan(20);
            }
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('plain selected-team-chip keeps the single-line pill', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[0]);
        await injectLongChips(page);
        const plain = await page.evaluate(() => {
            const chip = document.querySelector('[data-test-wrapping-chips] .selected-team-chip');
            chip.classList.remove('is-wrapping');
            const name = chip.querySelector('.team-name');
            return { nameWhiteSpace: getComputedStyle(name).whiteSpace, radius: getComputedStyle(chip).borderTopLeftRadius };
        });
        expect(plain.nameWhiteSpace).toBe('nowrap');
        expect(plain.radius).toBe('999px');
        await page.close();
    });

    test('editor divider separates only sections that are direct children of the editor', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[0]);
        const borders = await page.evaluate(() => {
            const editor = document.querySelector('.group-editor');
            const make = (name) => {
                const section = document.createElement('div');
                section.className = 'group-projects-subsection';
                section.setAttribute('data-test-section', name);
                section.textContent = name;
                return section;
            };
            const nestedHost = document.createElement('div');
            nestedHost.append(make('nested-a'), make('nested-b'));
            editor.append(make('first'), make('second'), make('third'), nestedHost);
            const top = (name) => getComputedStyle(document.querySelector(`[data-test-section="${name}"]`)).borderTopWidth;
            return { first: top('first'), second: top('second'), third: top('third'), nestedB: top('nested-b') };
        });
        expect(borders.first).toBe('0px');
        expect(borders.second).toBe('1px');
        expect(borders.third).toBe('1px');
        expect(borders.nestedB, 'a subsection nested in another wrapper is not divided').toBe('0px');
        await page.close();
    });

    test('the visibility row drops the 44px minimum only inside the Department editor', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const heights = await page.evaluate(() => {
                const inEditor = document.querySelector('.group-editor .group-visible-control');
                // The same shared control where it keeps its minimum: a bare page and the Board
                // composer harness, whose wrapper is a plain `div.group-editor`.
                const make = (host) => {
                    const label = document.createElement('label');
                    label.className = 'group-visible-control';
                    label.innerHTML = '<input type="checkbox"><span>Shared control</span>';
                    host.append(label);
                    return label;
                };
                const bare = make(document.body);
                const divEditor = document.createElement('div');
                divEditor.className = 'group-editor';
                document.body.append(divEditor);
                const boardComposerLike = make(divEditor);
                return {
                    inEditorTag: inEditor.closest('.group-editor').tagName,
                    inEditor: inEditor.getBoundingClientRect().height,
                    inEditorMin: getComputedStyle(inEditor).minHeight,
                    bareMin: getComputedStyle(bare).minHeight,
                    boardComposerLikeMin: getComputedStyle(boardComposerLike).minHeight,
                };
            });
            expect(heights.inEditorTag).toBe('FIELDSET');
            expect(heights.inEditor).toBeLessThan(44);
            expect(heights.inEditorMin).toBe('0px');
            expect(heights.bareMin).toBe('44px');
            expect(heights.boardComposerLikeMin).toBe('44px');
            await page.close();
        }
    });
});
