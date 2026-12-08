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

// `overrides` is JSON (the page cannot receive functions): any reference prop that is plain data.
async function openHarness(page, viewport, overrides = {}, capacityIssues = []) {
    await blockFonts(page);
    await page.route('**/api/settings/capacity-issues?*', (route) => route.fulfill({ json: { issues: capacityIssues } }));
    await page.route(harnessUrl, (route) => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: harnessHtml(JSON.stringify(overrides)),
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

// The approved mockup's section heights (px) for the four sections Task 3 owns, measured with the same
// stylesheet and fonts. The mounted editor may not be taller than the mockup in any of them.
// Data is pinned at 99: with the Excluded section above it Data gets its divider and measures 98.45 px (the mockup's
// 98.45 px rounds to 98), 0.05 px under the rounding step, so a one-pixel font-fallback difference would flip 98 to 99.
const MOCKUP_SECTION_HEIGHT = { Department: 109, Teams: 163, Data: 99, Delete: 55 };

async function ownedSectionHeights(page) {
    return page.$$eval('fieldset.group-editor > .group-projects-subsection', (sections) => {
        const heights = {};
        sections.forEach((section) => {
            const label = section.querySelector(':scope > .team-selector-label')?.textContent.trim().split(' ')[0]
                || (section.querySelector('.group-danger-zone') ? 'Delete' : '');
            if (['Department', 'Teams', 'Data', 'Delete'].includes(label)) heights[label] = Math.round(section.getBoundingClientRect().height);
        });
        return heights;
    });
}

test.describe('Department editor fit', () => {
    test('the regrouped Department, Teams, Data and Delete sections are no taller than the approved mockup at 1440x900 and 1280x720', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const metrics = await paneMetrics(page);
            const baseline = fixture.BASELINE_PANE_SCROLL_HEIGHT[viewport.width];
            const heights = await ownedSectionHeights(page);
            // eslint-disable-next-line no-console
            console.log(`mounted ${viewport.width}x${viewport.height}: pane scrollHeight=${metrics.scrollHeight} clientHeight=${metrics.clientHeight} (baseline ${baseline}); sections ${JSON.stringify(heights)}`);
            await page.locator('.group-modal').screenshot({
                path: path.join(screenshotDir, `mounted-${viewport.width}x${viewport.height}.png`),
            });
            await captureFullPane(page, `mounted-full-${viewport.width}x${viewport.height}.png`);
            expect(Object.keys(heights).sort()).toEqual(['Data', 'Delete', 'Department', 'Teams']);
            Object.entries(MOCKUP_SECTION_HEIGHT).forEach(([name, mockupHeight]) => {
                expect(heights[name], `${name} section height`).toBeLessThanOrEqual(mockupHeight);
            });
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('whole-pane scroll height is no taller than the recorded baseline', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const metrics = await paneMetrics(page);
            // eslint-disable-next-line no-console
            console.log(`whole pane ${viewport.width}x${viewport.height}: scrollHeight=${metrics.scrollHeight} (baseline ${fixture.BASELINE_PANE_SCROLL_HEIGHT[viewport.width]})`);
            expect(metrics.scrollHeight).toBeLessThanOrEqual(fixture.BASELINE_PANE_SCROLL_HEIGHT[viewport.width]);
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
        // A detached host that carries the editor class, so the rule is proven without touching the live editor.
        const borders = await page.evaluate(() => {
            const editor = document.createElement('div');
            editor.className = 'group-editor';
            document.body.append(editor);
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
            const top = (name) => getComputedStyle(editor.querySelector(`[data-test-section="${name}"]`)).borderTopWidth;
            return { first: top('first'), second: top('second'), third: top('third'), nestedB: top('nested-b') };
        });
        expect(borders.first).toBe('0px');
        expect(borders.second).toBe('1px');
        expect(borders.third).toBe('1px');
        expect(borders.nestedB, 'a subsection nested in another wrapper is not divided').toBe('0px');
        await page.close();
    });

    test('in the mounted editor the sections show the 1px divider between them and none above the first', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const sections = await page.$$eval('fieldset.group-editor > .group-projects-subsection', (nodes) => nodes.map((node) => ({
                label: node.querySelector(':scope > .team-selector-label')?.textContent.trim().split(' ')[0] || 'Delete',
                top: getComputedStyle(node).borderTopWidth,
                afterSection: node.previousElementSibling?.classList.contains('group-projects-subsection') === true,
            })));
            expect(sections[0].label).toBe('Department');
            expect(sections[0].top, 'no divider above the first section').toBe('0px');
            expect(sections.at(-1).label).toBe('Delete');
            expect(sections.at(-1).top).toBe('1px');
            expect(sections.find((section) => section.label === 'Teams').top).toBe('1px');
            sections.slice(1).filter((section) => section.afterSection).forEach((section) => {
                expect(section.top, `${section.label} divider`).toBe('1px');
            });
            await page.close();
        }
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

// Task 3 sections: Department, Teams, Data and Delete.
async function sentenceLines(page) {
    return page.$$eval(
        'fieldset.group-editor .group-field-helper, fieldset.group-editor .group-visible-helper, fieldset.group-editor .group-modal-meta, fieldset.group-editor .team-selector-empty',
        (nodes) => nodes.filter((node) => node.textContent.trim()).map((node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)));
            const box = node.getBoundingClientRect();
            const editor = node.closest('.group-editor').getBoundingClientRect();
            return {
                text: node.textContent.trim().slice(0, 70),
                lines: tops.size,
                inDanger: Boolean(node.closest('.group-danger-zone')),
                overflowsEditor: box.right > editor.right + 0.5,
            };
        }),
    );
}

test.describe('Department editor sections', () => {
    test('every purpose sentence and tools line is one line and stays inside the editor at both viewports', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const sentences = await sentenceLines(page);
            const texts = sentences.map((sentence) => sentence.text);
            ['Only affects your own Department menu.', 'Creates a new Department with a copy of these settings.',
                'Teams whose Jira work belongs to this Department. Maximum 12.', 'Search list: 12 Teams, cached 2 minutes ago.',
                "Downloads this Department's saved settings.", "Replaces only this Department's settings draft; Save to persist."]
                .forEach((expected) => expect(texts.some((text) => text.startsWith(expected.slice(0, 40))), expected).toBe(true));
            sentences.forEach((sentence) => {
                expect(sentence.overflowsEditor, sentence.text).toBe(false);
                // The Delete sentence shares its row with the button and is the one recorded two-line text.
                if (sentence.inDanger) expect(sentence.lines, sentence.text).toBeLessThanOrEqual(2);
            });
            const wrapped = sentences.filter((sentence) => !sentence.inDanger && sentence.lines > 1).map((sentence) => sentence.text);
            // Every Department, Teams, Components, Allocation, Ad Hoc, Excluded and Data sentence must be single-line.
            expect(wrapped, 'wrapped sentences').toEqual([]);
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('every first-run guide target resolves in the mounted editor, with Refresh allowed and the Team input present', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[1], { firstRunConfigurationActive: true });
        for (const target of ['name', 'teams', 'components', 'favorite', 'visibility']) {
            await expect(page.locator(`[data-first-run-guide-target="${target}"]`), target).toHaveCount(1);
        }
        await expect(page.locator('button[data-first-run-guide-allow="teams"]')).toHaveCount(1);
        await expect(page.locator('button[data-first-run-guide-allow="teams"]')).toHaveText('Refresh teams');
        await expect(page.locator('fieldset.group-editor [data-first-run-guide-allow="teams"]')).toHaveCount(1);
        await expect(page.locator('[data-onboarding-target="configuration-team-add"]')).toHaveCount(1);
        await page.close();
        const ordinary = await context.newPage();
        await openHarness(ordinary, VIEWPORTS[0]);
        await expect(ordinary.locator('[data-onboarding-target="configuration-team-add"]')).toHaveCount(1);
        await expect(ordinary.locator('button[data-first-run-guide-allow]')).toHaveCount(0);
        await ordinary.close();
    });

    test('exactly 12 Teams replace the input with the cap sentence and every chip stays visible inside the editor', async ({ context }) => {
        const twelve = fixture.referenceDepartment({ teamIds: fixture.REFERENCE_TEAMS.map((team) => team.id) });
        const groups = [twelve, ...fixture.referenceDepartments().slice(1)];
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, {
                activeGroupDraft: twelve, filteredGroupDrafts: groups, groupDraft: { groups, defaultGroupId: '' },
            });
            const teams = page.locator('fieldset.group-editor > .team-selector');
            await expect(teams.getByText('Teams 12 of 12')).toBeVisible();
            await expect(teams.getByText('12 of 12 Teams selected.')).toBeVisible();
            await expect(teams.locator('input')).toHaveCount(0);
            const chips = await teams.locator('.selected-team-chip').evaluateAll((nodes) => {
                const editor = nodes[0].closest('.group-editor').getBoundingClientRect();
                return nodes.map((node) => {
                    const box = node.getBoundingClientRect();
                    return { visible: box.width > 0 && box.height > 0, inside: box.left >= editor.left && box.right <= editor.right };
                });
            });
            expect(chips).toHaveLength(12);
            chips.forEach((chip) => expect(chip).toEqual({ visible: true, inside: true }));
            await page.close();
        }
    });

    test('a 120-character Team name wraps inside the editor and keeps its remove button inside the pane', async ({ context }) => {
        const longName = 'Team-'.repeat(24);
        expect(longName).toHaveLength(120);
        const department = fixture.referenceDepartment({ teamIds: [longName, 'team-01'] });
        const groups = [department, ...fixture.referenceDepartments().slice(1)];
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, {
                activeGroupDraft: department, filteredGroupDrafts: groups, groupDraft: { groups, defaultGroupId: '' },
            });
            const geometry = await page.locator('fieldset.group-editor > .team-selector .selected-team-chip').evaluateAll((chips) => {
                const editor = chips[0].closest('.group-editor').getBoundingClientRect();
                return chips.map((chip) => {
                    const box = chip.getBoundingClientRect();
                    const remove = chip.querySelector('.remove-btn').getBoundingClientRect();
                    const name = chip.querySelector('.team-name');
                    return {
                        wrapping: chip.classList.contains('is-wrapping'),
                        inside: box.left >= editor.left && box.right <= editor.right,
                        removeInside: remove.width > 0 && remove.left >= editor.left && remove.right <= editor.right,
                        clipped: name.scrollWidth > name.clientWidth,
                    };
                });
            });
            expect(geometry).toHaveLength(2);
            geometry.forEach((chip) => expect(chip).toEqual({ wrapping: true, inside: true, removeInside: true, clipped: false }));
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('with an empty Team catalog the search stays visible but disabled beside its notice', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[1], { availableTeams: [] });
        const teams = page.locator('fieldset.group-editor > .team-selector');
        await expect(teams.getByText('No Teams available. Load tasks first or use Refresh teams above.')).toBeVisible();
        await expect(teams.locator('input.team-search-input')).toBeVisible();
        await expect(teams.locator('input.team-search-input')).toBeDisabled();
        await page.close();
        const ready = await context.newPage();
        await openHarness(ready, VIEWPORTS[1]);
        await expect(ready.locator('fieldset.group-editor > .team-selector input.team-search-input')).toBeEnabled();
        await ready.close();
    });

    test('while favorite preferences save, each disabled heart shows its reason inside its row', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, { groupVisibilitySaving: true });
            const rows = await page.locator('.group-list-item', { has: page.locator('.group-list-star') }).evaluateAll((nodes) => nodes.map((node) => {
                const reason = node.querySelector(':scope > .group-modal-meta');
                const rowBox = node.getBoundingClientRect();
                const box = reason ? reason.getBoundingClientRect() : null;
                return {
                    heartDisabled: node.querySelector('.group-list-star').disabled,
                    text: reason ? reason.textContent : null,
                    inside: box ? box.left >= rowBox.left && box.right <= rowBox.right && box.bottom <= rowBox.bottom : false,
                    clipped: reason ? reason.scrollWidth > reason.clientWidth : true,
                };
            }));
            expect(rows.length).toBeGreaterThan(0);
            rows.forEach((row) => expect(row).toEqual({ heartDisabled: true, text: 'Saving your favorite…', inside: true, clipped: false }));
            await page.close();
        }
    });

    test('Sprint-gated and loading states show visible text, never title only, without horizontal scroll', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, { sprintGated: true, loadingTeams: true });
            const teams = page.locator('fieldset.group-editor > .team-selector');
            await expect(teams.getByText('Teams not in the selected Sprint are listed but cannot be added.')).toBeVisible();
            await expect(teams.getByText('Loading teams...')).toBeVisible();
            await expect(teams.locator('[title]:not(.remove-btn)')).toHaveCount(0);
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
            const waiting = await context.newPage();
            await openHarness(waiting, viewport, { teamCatalogCanRefresh: false, teamCatalogReady: false });
            await expect(waiting.getByText('Waiting for Sprint data...')).toBeVisible();
            await expect(waiting.getByRole('button', { name: 'Refresh teams' })).toBeDisabled();
            await waiting.close();
        }
    });

    test('Import JSON is a visible row whose text area appears only after it is chosen', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[0]);
        await expect(page.getByRole('button', { name: 'Export JSON' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Import JSON' })).toBeVisible();
        await expect(page.locator('fieldset.group-editor textarea')).toHaveCount(0);
        await page.close();
        const open = await context.newPage();
        await openHarness(open, VIEWPORTS[0], { showGroupImport: true });
        await expect(open.locator('fieldset.group-editor textarea')).toBeVisible();
        await expect(open.getByRole('button', { name: 'Apply Import' })).toBeVisible();
        await open.close();
    });
});

// Task 4 sections: Components, Ad Hoc capacity and Excluded capacity.
const CAPACITY_SECTIONS = [
    { heading: 'Components', chips: 4, helperStart: "Jira Components that scope this Department's" },
    { heading: 'Ad Hoc capacity', chips: 7, helperStart: 'whose work is extra or urgent client needs' },
    { heading: 'Excluded capacity', chips: 5, helperStart: "whose work is not counted in a Team's capacity" },
];

function capacitySection(page, heading) {
    return page.locator('fieldset.group-editor > .group-projects-subsection', {
        has: page.locator(':scope > .team-selector-label', { hasText: new RegExp(`^${heading}$`) }),
    });
}

async function sectionLines(section, selector) {
    return section.locator(selector).first().evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return {
            lines: new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size,
            overflowsEditor: node.getBoundingClientRect().right > node.closest('.group-editor').getBoundingClientRect().right + 0.5,
        };
    });
}

async function chipGeometry(section) {
    return section.locator('.selected-team-chip').evaluateAll((chips) => {
        const editor = chips[0].closest('.group-editor').getBoundingClientRect();
        return chips.map((chip) => {
            const box = chip.getBoundingClientRect();
            const name = chip.querySelector('.team-name');
            return {
                visible: box.width > 0 && box.height > 0,
                inside: box.left >= editor.left && box.right <= editor.right,
                clipped: name.scrollWidth > name.clientWidth,
                wrapping: chip.classList.contains('is-wrapping'),
                nameHeight: name.getBoundingClientRect().height,
            };
        });
    });
}

test.describe('Department editor Components, Ad Hoc and Excluded sections', () => {
    test('capacity issues pack single-line summaries with Jira type icons and reveal full text', async ({ context }) => {
        const adHoc = ['Review urgent customer requests across product teams', 'Partner intake', 'Support handover',
            'Triage new requests', 'Client follow-up', 'Customer escalation review', 'Incident coordination'];
        const excluded = ['Coordinate delivery planning and quarterly operational commitments', 'Performance reviews',
            'Development lead duties', 'Plan team offsites'];
        const initiative = { id: '101', name: 'Initiative', hierarchyLevel: 2 };
        const epic = { id: '102', name: 'Epic', hierarchyLevel: 1 };
        const issues = [
            ...adHoc.map((summary, index) => ({ key: fixture.REFERENCE_AD_HOC_KEYS[index], summary, issueType: initiative })),
            ...excluded.map((summary, index) => ({ key: fixture.REFERENCE_EXCLUDED_KEYS[index], summary, issueType: epic })),
        ];
        for (const viewport of [...VIEWPORTS, { width: 390, height: 844 }]) {
            const page = await context.newPage();
            const lookups = [];
            page.on('request', request => {
                const url = new URL(request.url());
                if (url.pathname === '/api/settings/capacity-issues') lookups.push(url.searchParams.get('keys').split(','));
            });
            await page.route('**/api/issue-type-icon/*', route => route.fulfill({
                contentType: 'image/svg+xml',
                body: route.request().url().endsWith('/101')
                    ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#18745a" d="M2 3 8 1l6 2v5c0 3-3 5.5-6 7-3-1.5-6-4-6-7z"/></svg>'
                    : '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#8a46bd" d="M9 0 2 9h5l-1 7 8-10H9z"/></svg>',
            }));
            await openHarness(page, viewport, { entityNames: { parent: 'Initiative', parentPlural: 'Initiatives' } }, issues);
            for (const [heading, example] of [['Ad Hoc capacity', issues[0]], ['Excluded capacity', issues[adHoc.length]]]) {
                const section = capacitySection(page, heading);
                const chip = section.locator('.selected-team-chip').first();
                const name = chip.locator('.team-name');
                await expect(name).toHaveText(example.summary);
                await expect(chip.locator('svg image')).toHaveAttribute('href', `/api/issue-type-icon/${example.issueType.id}`);
                const geometry = await chipGeometry(section);
                expect(geometry[0]).toMatchObject({ inside: true, clipped: true });
                expect(geometry.every(item => item.inside && item.nameHeight === geometry[0].nameHeight)).toBe(true);
                await expect(name).toHaveCSS('text-overflow', 'ellipsis');
                await expect(name).toHaveCSS('white-space', 'nowrap');
                const [first, second] = await section.locator('.selected-team-chip').evaluateAll(chips => (
                    chips.slice(0, 2).map(item => item.getBoundingClientRect().top)
                ));
                if (viewport.width > 390) expect(first).toBe(second);

                const readout = `${example.summary} · ${example.issueType.name} · ${example.key}`;
                const tooltip = page.getByRole('tooltip').filter({ hasText: readout });
                if (viewport.width > 390) {
                    await name.hover();
                    await expect(tooltip).toBeVisible();
                    const box = await tooltip.boundingBox();
                    expect(box.x).toBeGreaterThanOrEqual(0);
                    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
                    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
                    await page.mouse.move(0, 0);
                    await expect(tooltip).toBeHidden();
                    await section.getByRole('button').nth(1).focus();
                    await page.keyboard.press('Shift+Tab');
                    await expect(chip.getByRole('button', { name: `Remove ${readout}` })).toBeFocused();
                    await expect(tooltip).toBeVisible();
                    await page.keyboard.press('Escape');
                    await expect(tooltip).toBeHidden();
                }
                await expect(section.locator('input.team-search-input')).toBeVisible();
            }
            const fallbackKey = fixture.REFERENCE_EXCLUDED_KEYS.at(-1);
            await expect(capacitySection(page, 'Excluded capacity').getByRole('button', { name: `Remove ${fallbackKey}` })).toBeVisible();
            expect(lookups).toEqual([[...fixture.REFERENCE_AD_HOC_KEYS, ...fixture.REFERENCE_EXCLUDED_KEYS].sort()]);
            if (viewport.width === 1440) await captureFullPane(page, 'capacity-after.png');
            await page.close();
        }
    });

    for (const parentPlural of ['Epics', 'Initiatives']) {
        test(`each section shows its heading, purpose sentence, every chip and one search inside the editor (${parentPlural})`, async ({ context }) => {
            for (const viewport of VIEWPORTS) {
                const page = await context.newPage();
                await openHarness(page, viewport, { entityNames: { parentPlural } });
                for (const { heading, chips, helperStart } of CAPACITY_SECTIONS) {
                    const section = capacitySection(page, heading);
                    await expect(section, `${heading} is a direct child of the editor`).toHaveCount(1);
                    await expect(section.locator(':scope > .team-selector-label')).toBeVisible();
                    const helper = section.locator(':scope > .group-field-helper');
                    await expect(helper, `${heading} purpose sentence`).toBeVisible();
                    await expect(helper).toContainText(helperStart);
                    if (heading !== 'Components') {
                        await expect(helper).toContainText(parentPlural);
                        await expect(helper).toContainText('Keys from the other era stay listed.');
                    }
                    const geometry = await chipGeometry(section);
                    expect(geometry, `${heading} chip count`).toHaveLength(chips);
                    geometry.forEach((chip) => expect(chip, `${heading} chip`).toMatchObject({ visible: true, inside: true, clipped: false, wrapping: true }));
                    await expect(section.locator('input.team-search-input'), `${heading} search is always visible`).toBeVisible();
                    if (heading !== 'Components') {
                        await expect(section.locator('input.team-search-input')).toHaveAttribute('placeholder', `Search ${parentPlural} by key or summary...`);
                    } else {
                        await expect(section.locator('input.team-search-input')).toHaveAttribute('placeholder', 'Search Components to add...');
                    }
                    await expect(section.locator('button'), `${heading} has only chip remove buttons, no reveal control`).toHaveCount(chips);
                }
                await expect(page.locator('fieldset.group-editor .component-chip, fieldset.group-editor .component-selector, fieldset.group-editor [class*="component-search"], fieldset.group-editor .selected-components-list')).toHaveCount(0);
                const metrics = await paneMetrics(page);
                expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
                await page.close();
            }
        });

        test(`the Ad Hoc and Excluded purpose sentences are one line (${parentPlural})`, async ({ context }) => {
            for (const viewport of VIEWPORTS) {
                const page = await context.newPage();
                await openHarness(page, viewport, { entityNames: { parentPlural } });
                for (const heading of ['Ad Hoc capacity', 'Excluded capacity']) {
                    const measured = await sectionLines(capacitySection(page, heading), ':scope > .group-field-helper');
                    expect(measured.lines, `${heading} at ${viewport.width}`).toBe(1);
                    expect(measured.overflowsEditor).toBe(false);
                }
                await page.close();
            }
        });
    }

    test('the Components purpose sentence is one line with either noun', async ({ context }) => {
        for (const parentPlural of ['Epics', 'Initiatives']) {
            for (const viewport of VIEWPORTS) {
                const page = await context.newPage();
                await openHarness(page, viewport, { entityNames: { parentPlural } });
                const helper = capacitySection(page, 'Components').locator(':scope > .group-field-helper');
                const measured = await sectionLines(capacitySection(page, 'Components'), ':scope > .group-field-helper');
                const widths = await helper.evaluate((node) => {
                    const clone = node.cloneNode(true);
                    clone.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;width:auto;';
                    node.parentNode.append(clone);
                    const needed = Math.round(clone.getBoundingClientRect().width);
                    clone.remove();
                    return { needed, box: Math.round(node.getBoundingClientRect().width) };
                });
                // eslint-disable-next-line no-console
                console.log(`Components helper ${viewport.width}x${viewport.height} ${parentPlural}: text ${widths.needed}px in a ${widths.box}px line`);
                expect(measured.lines, `Components at ${viewport.width} with ${parentPlural}`).toBe(1);
                expect(widths.needed).toBeLessThanOrEqual(widths.box);
                await page.close();
            }
        }
    });

    test('a 120-character Component, Ad Hoc key and Excluded key wrap inside the editor with no horizontal scroll', async ({ context }) => {
        const long = (prefix) => `${prefix}-`.repeat(40).slice(0, 120);
        const department = fixture.referenceDepartment({
            missingInfoComponents: [long('Component'), ...fixture.REFERENCE_COMPONENTS],
            adHocCapacityEpics: [long('ADHOC'), ...fixture.REFERENCE_AD_HOC_KEYS],
            excludedCapacityEpics: [long('EXCLUDED'), ...fixture.REFERENCE_EXCLUDED_KEYS],
        });
        const groups = [department, ...fixture.referenceDepartments().slice(1)];
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, {
                activeGroupDraft: department, filteredGroupDrafts: groups, groupDraft: { groups, defaultGroupId: '' },
            });
            for (const { heading, chips } of CAPACITY_SECTIONS) {
                const geometry = await chipGeometry(capacitySection(page, heading));
                expect(geometry, `${heading} chips`).toHaveLength(chips + 1);
                geometry.forEach((chip) => expect(chip, heading).toMatchObject({ visible: true, inside: true, clipped: false, wrapping: true }));
                expect(geometry[0].nameHeight, `${heading} long value wraps`).toBeGreaterThan(20);
            }
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.locator('.group-modal').screenshot({ path: path.join(screenshotDir, `mounted-long-capacity-${viewport.width}x${viewport.height}.png`) });
            await page.close();
        }
    });

    test('an empty Components list shows the Teams-only sentence and keeps the search visible', async ({ context }) => {
        const department = fixture.referenceDepartment({ missingInfoComponents: [] });
        const groups = [department, ...fixture.referenceDepartments().slice(1)];
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, {
                activeGroupDraft: department, filteredGroupDrafts: groups, groupDraft: { groups, defaultGroupId: '' },
            });
            const section = capacitySection(page, 'Components');
            await expect(section.locator('.selected-team-chip')).toHaveCount(0);
            await expect(section.locator('.team-selector-empty')).toHaveText(
                "No Components: Missing Information and Lead Times use Teams only, and the Legacy Board's Component scope is unavailable.",
            );
            await expect(section.locator('input.team-search-input')).toBeVisible();
            const measured = await sectionLines(section, '.team-selector-empty');
            expect(measured.overflowsEditor).toBe(false);
            await page.close();
        }
    });

    test('the divider now separates Data from the Excluded section above it and every capacity section from its neighbour', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[0]);
        const tops = await page.$$eval('fieldset.group-editor > .group-projects-subsection', (nodes) => nodes.map((node) => ({
            label: node.querySelector(':scope > .team-selector-label')?.textContent.trim().split(' ')[0] || 'Delete',
            top: getComputedStyle(node).borderTopWidth,
        })));
        const byLabel = Object.fromEntries(tops.map((entry) => [entry.label, entry.top]));
        ['Components', 'Ad', 'Excluded', 'Data', 'Delete'].forEach((label) => expect(byLabel[label], `${label} divider`).toBe('1px'));
        await page.close();
    });

    test('a Department with no scope keeps its disabled-heart reason fully visible inside a long-named left-list row', async ({ context }) => {
        const blank = fixture.referenceDepartment({
            id: 'blank',
            name: 'Platform Reliability Engineering and Cross-Region Delivery Enablement Department',
            teamIds: [], missingInfoComponents: [], excludedCapacityEpics: [], adHocCapacityEpics: [], allocationTypes: [],
        });
        const groups = [...fixture.referenceDepartments(), blank];
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, { filteredGroupDrafts: groups, groupDraft: { groups, defaultGroupId: '' } });
            const row = page.locator('.group-list-item', { has: page.locator('.group-modal-meta') });
            await expect(row).toHaveCount(1);
            const geometry = await row.evaluate((node) => {
                const reason = node.querySelector(':scope > .group-modal-meta');
                const name = node.querySelector('.group-list-select, .group-list-name-input');
                const heart = node.querySelector('.group-list-star');
                const rect = (element) => element.getBoundingClientRect();
                const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
                const rowBox = rect(node);
                const reasonBox = rect(reason);
                const range = document.createRange();
                range.selectNodeContents(reason);
                return {
                    text: reason.textContent,
                    clipped: reason.scrollWidth > reason.clientWidth,
                    inside: reasonBox.left >= rowBox.left && reasonBox.right <= rowBox.right && reasonBox.bottom <= rowBox.bottom,
                    overlapsName: overlaps(reasonBox, rect(name)),
                    overlapsHeart: overlaps(reasonBox, rect(heart)),
                    heartDisabled: heart.disabled,
                    lines: new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size,
                    paintedInsideRow: [...range.getClientRects()].every((box) => box.left >= rowBox.left && box.right <= rowBox.right),
                };
            });
            expect(geometry.text).toBe('Add a Team first');
            expect(geometry.heartDisabled).toBe(true);
            expect(geometry.clipped, 'reason text is not clipped').toBe(false);
            expect(geometry.inside, 'reason box sits inside the row').toBe(true);
            expect(geometry.paintedInsideRow, 'every painted line of the reason sits inside the row').toBe(true);
            expect(geometry.overlapsName).toBe(false);
            expect(geometry.overlapsHeart).toBe(false);
            await page.close();
        }
    });
});

// Task 5 section: DELIVERY Allocation.
const ALLOCATION_SOURCE_SENTENCE = "Initiative Allocation values defining this Department's DELIVERY Board, each Product or Tech; unmapped is No Allocation.";
const ALLOCATION_ADMIN_SENTENCE = 'Ask an administrator to save the DELIVERY Allocation field in Project config → Field mapping to list its values.';

function allocationEditorProps(department, extra = {}) {
    const groups = [department, ...fixture.referenceDepartments().slice(1)];
    return { activeGroupDraft: department, filteredGroupDrafts: groups, groupDraft: { groups, defaultGroupId: '' }, ...extra };
}

async function allocationGeometry(page) {
    return page.locator('fieldset.group-editor > [data-allocation-types]').evaluate((section) => {
        const editor = section.closest('.group-editor').getBoundingClientRect();
        const box = (node) => node.getBoundingClientRect();
        const lines = (node) => {
            const range = document.createRange();
            range.selectNodeContents(node);
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
        };
        const helper = section.querySelector(':scope > .group-field-helper');
        const product = section.querySelector('[data-allocation-type="product"]');
        const tech = section.querySelector('[data-allocation-type="tech"]');
        return {
            helperText: helper ? helper.textContent.trim() : null,
            helperLines: helper ? lines(helper) : 0,
            inputs: section.querySelectorAll('input').length,
            revealButtons: [...section.querySelectorAll('button')].filter((button) => button.textContent.includes('Add Allocation value')).length,
            capText: [...section.querySelectorAll(':scope > .group-field-helper')].map((node) => node.textContent.trim()).find((text) => text.endsWith('values selected.')) || null,
            sideBySide: box(tech).left >= box(product).right - 1 && Math.abs(box(tech).top - box(product).top) < 1,
            chips: [...section.querySelectorAll('.selected-team-chip')].map((chip) => {
                const rect = box(chip);
                const name = chip.querySelector('.team-name');
                return {
                    wrapping: chip.classList.contains('is-wrapping'),
                    visible: rect.width > 0 && rect.height > 0,
                    inside: rect.left >= editor.left && rect.right <= editor.right,
                    clipped: name.scrollWidth > name.clientWidth,
                };
            }),
        };
    });
}

test.describe('Department editor DELIVERY Allocation section', () => {
    test('the saved-field purpose sentence is one line at 1440x900 and 1280x720', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const measured = await page.locator('[data-allocation-types] > .group-field-helper').evaluate((node) => {
                const clone = node.cloneNode(true);
                Object.assign(clone.style, { whiteSpace: 'nowrap', display: 'inline-block', width: 'max-content', position: 'absolute' });
                node.parentNode.append(clone);
                const natural = clone.getBoundingClientRect().width;
                clone.remove();
                return { natural, available: node.getBoundingClientRect().width };
            });
            // eslint-disable-next-line no-console
            console.log(`allocation sentence ${viewport.width}x${viewport.height}: ${measured.natural.toFixed(1)}px in a ${measured.available.toFixed(1)}px line`);
            expect((await allocationGeometry(page)).helperLines, 'purpose sentence is one line').toBe(1);
            await page.close();
        }
    });

    test('with a saved field it shows the purpose text, always-visible search and Product beside Tech inside the editor', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport);
            const geometry = await allocationGeometry(page);
            expect(geometry.helperText).toBe(ALLOCATION_SOURCE_SENTENCE);
            expect(geometry.inputs).toBe(1);
            expect(geometry.revealButtons).toBe(0);
            expect(geometry.sideBySide, 'Product and Tech sit side by side').toBe(true);
            expect(geometry.chips).toHaveLength(2);
            geometry.chips.forEach((chip) => expect(chip).toEqual({ wrapping: true, visible: true, inside: true, clipped: false }));
            const input = page.locator('fieldset.group-editor > [data-allocation-types] input.team-search-input');
            await expect(input).toBeVisible();
            await expect(input).toHaveAttribute('placeholder', 'Type to search Allocation values');
            await expect(input).not.toBeFocused();
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('a 120-character Allocation value wraps inside its column with no horizontal scroll', async ({ context }) => {
        const long = 'Allocation-'.repeat(11).slice(0, 120);
        expect(long).toHaveLength(120);
        const department = fixture.referenceDepartment({ allocationTypes: [{ value: long, type: 'product' }, { value: 'Operations', type: 'tech' }] });
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, allocationEditorProps(department));
            const geometry = await allocationGeometry(page);
            geometry.chips.forEach((chip) => expect(chip).toEqual({ wrapping: true, visible: true, inside: true, clipped: false }));
            const nameHeight = await page.locator('[data-allocation-type="product"] .team-name').evaluate((node) => node.getBoundingClientRect().height);
            expect(nameHeight, 'the long value wraps onto more than one line').toBeGreaterThan(20);
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('exactly 200 values replace the input with the cap sentence and every chip stays visible', async ({ context }) => {
        const allocationTypes = Array.from({ length: 200 }, (_, index) => ({ value: `Value ${index}`, type: index % 2 ? 'tech' : 'product' }));
        const department = fixture.referenceDepartment({ allocationTypes });
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, allocationEditorProps(department));
            const geometry = await allocationGeometry(page);
            expect(geometry.capText).toBe('200 of 200 values selected.');
            expect(geometry.inputs).toBe(0);
            expect(geometry.chips).toHaveLength(200);
            geometry.chips.forEach((chip) => expect(chip).toMatchObject({ visible: true, inside: true, clipped: false }));
            const metrics = await paneMetrics(page);
            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
            await page.close();
        }
    });

    test('promoted without a saved field shows the administrator sentence on one line, no input, and removable saved values', async ({ context }) => {
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, { savedWorkConfigurations: null });
            const geometry = await allocationGeometry(page);
            expect(geometry.helperText).toBe(ALLOCATION_ADMIN_SENTENCE);
            expect(geometry.helperLines).toBe(1);
            expect(geometry.inputs).toBe(0);
            expect(geometry.chips).toHaveLength(2);
            await expect(page.getByRole('button', { name: 'Remove product value Platform renewal' })).toBeVisible();
            await page.close();
        }
    });

    test('while the saved bundle loads the section and values show and only the administrator sentence is held back', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[0], { savedWorkConfigurations: null, bundleLoading: true });
        const geometry = await allocationGeometry(page);
        expect(geometry.helperText).toBeNull();
        expect(geometry.inputs).toBe(0);
        expect(geometry.chips).toHaveLength(2);
        await page.close();
    });

    test('an unpromoted workspace shows the section only for a Department that holds Allocation values', async ({ context }) => {
        const page = await context.newPage();
        await openHarness(page, VIEWPORTS[0], { promoted: false });
        await expect(page.locator('fieldset.group-editor > [data-allocation-types]')).toHaveCount(1);
        await page.close();
        const empty = fixture.referenceDepartment({ allocationTypes: [] });
        const bare = await context.newPage();
        await openHarness(bare, VIEWPORTS[0], allocationEditorProps(empty, { promoted: false }));
        await expect(bare.locator('[data-allocation-types]')).toHaveCount(0);
        await bare.close();
    });
});

// Task 6: the tab strip shows why Department labels is disabled, on the same row, only while it is disabled.
async function tabBarGeometry(page) {
    return page.evaluate(() => {
        const bar = document.querySelector('.work-config-tabbar');
        const rect = (node) => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height }; };
        const tabNodes = [...bar.querySelectorAll('[role="tab"]')];
        const reasonNode = document.getElementById('department-labels-reason');
        const style = reasonNode ? getComputedStyle(reasonNode) : null;
        return {
            bar: rect(bar),
            tablist: rect(bar.querySelector('[role="tablist"]')),
            tabs: tabNodes.map(rect),
            tabTexts: tabNodes.map((tab) => tab.textContent),
            reason: reasonNode ? rect(reasonNode) : null,
            reasonText: reasonNode ? reasonNode.textContent : null,
            reasonInTablist: reasonNode ? Boolean(reasonNode.closest('[role="tablist"]')) : null,
            reasonLineHeight: style ? (parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.4) : null,
            reasonScroll: reasonNode ? { scrollWidth: reasonNode.scrollWidth, clientWidth: reasonNode.clientWidth } : null,
            labelsTab: { disabled: tabNodes[1].disabled, describedBy: tabNodes[1].getAttribute('aria-describedby'), title: tabNodes[1].getAttribute('title') },
            pageScroll: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        };
    });
}

test.describe('Department tab strip', () => {
    for (const viewport of VIEWPORTS) {
        test(`the disabled Department labels reason shares one row with the three tabs and does not grow the row at ${viewport.width}x${viewport.height}`, async ({ context }) => {
            const enabledPage = await context.newPage();
            await openHarness(enabledPage, viewport, { labelsTabEnabled: true });
            const enabled = await tabBarGeometry(enabledPage);
            await enabledPage.close();
            expect(enabled.reason, 'no reason while the tab is enabled').toBeNull();
            expect(enabled.labelsTab.describedBy).toBeNull();

            const page = await context.newPage();
            await openHarness(page, viewport, { labelsTabEnabled: false });
            const disabled = await tabBarGeometry(page);
            console.log(`tab row ${viewport.width}x${viewport.height}: enabled bar height=${enabled.bar.height} disabled bar height=${disabled.bar.height}; tabs ${JSON.stringify(disabled.tabs.map((tab) => [Math.round(tab.left), Math.round(tab.right)]))}; reason ${JSON.stringify(disabled.reason)} lineHeight=${disabled.reasonLineHeight}`);
            await page.screenshot({ path: path.join(screenshotDir, `tab-row-disabled-${viewport.width}x${viewport.height}.png`), clip: { x: 0, y: 0, width: viewport.width, height: 260 } });

            expect(disabled.tabTexts).toEqual(['Department setup', 'Department labels', 'Boards']);
            expect(disabled.reasonText).toBe('Save a Department first');
            expect(disabled.reasonInTablist, 'the reason is a sibling of the tablist').toBe(false);
            expect(disabled.labelsTab).toEqual({ disabled: true, describedBy: 'department-labels-reason', title: null });
            // One row: every tab shares a top, the reason is centred on the tab row and clear of the last tab on its right.
            for (const tab of disabled.tabs) expect(Math.abs(tab.top - disabled.tabs[0].top)).toBeLessThanOrEqual(1);
            const tabCentre = (disabled.tabs[0].top + disabled.tabs[0].bottom) / 2;
            expect(Math.abs((disabled.reason.top + disabled.reason.bottom) / 2 - tabCentre)).toBeLessThanOrEqual(1);
            expect(disabled.reason.top).toBeGreaterThanOrEqual(disabled.bar.top - 1);
            expect(disabled.reason.bottom).toBeLessThanOrEqual(disabled.bar.bottom + 1);
            expect(disabled.reason.left).toBeGreaterThanOrEqual(disabled.tabs[2].right - 1);
            expect(disabled.reason.right).toBeLessThanOrEqual(disabled.bar.right + 1);
            // No wrap: a single line of text, nothing clipped.
            expect(disabled.reason.height).toBeLessThanOrEqual(disabled.reasonLineHeight * 1.2);
            expect(disabled.reasonScroll.scrollWidth).toBeLessThanOrEqual(disabled.reasonScroll.clientWidth);
            // The reason does not make the row taller, and the tabs do not move.
            expect(disabled.bar.height).toBe(enabled.bar.height);
            expect(disabled.tablist.height).toBe(enabled.tablist.height);
            expect(Math.abs(disabled.tabs[0].top - enabled.tabs[0].top)).toBeLessThanOrEqual(0.5);
            expect(disabled.pageScroll).toBeLessThanOrEqual(0);
            await page.close();
        });
    }
});

// Task 6: with the real first-run guide mounted over the new sections, every step resolves its target and
// owns focus, inert controls stay inert, and the Components step repeats the editor's own purpose sentence.
test.describe('First-run guide over the Department editor', () => {
    test('every step resolves its real target, keeps other controls inert and allows only Refresh on Teams', async ({ context }) => {
        const COMPONENTS_SENTENCE = "Jira Components that scope this Department's Epics: Missing Information, Lead Times, and the Legacy Board (Boards tab).";
        for (const viewport of VIEWPORTS) {
            const page = await context.newPage();
            await openHarness(page, viewport, { firstRunConfigurationActive: true, guideStep: 'name' });
            const guide = page.locator('.first-run-configuration-guide');
            const steps = ['name', 'teams', 'components', 'favorite', 'visibility'];
            for (let index = 0; index < steps.length; index += 1) {
                const step = steps[index];
                await expect(guide.locator('.first-run-configuration-progress'), step).toHaveText(`Step ${index + 1} of 5`);
                const target = page.locator(`[data-first-run-guide-target="${step}"]`);
                await expect(target, step).toHaveCount(1);
                await expect(target).toBeVisible();
                await expect(guide.locator('.first-run-configuration-error'), `${step}: no missing-target error`).toHaveCount(0);
                const state = await page.evaluate((name) => {
                    const targetNode = document.querySelector(`[data-first-run-guide-target="${name}"]`);
                    const refresh = document.querySelector('button[data-first-run-guide-allow]');
                    const del = [...document.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Delete Department');
                    const addTeam = document.querySelector('[data-onboarding-target="configuration-team-add"]');
                    const owns = (node) => Boolean(node && (node === targetNode || targetNode.contains(node)));
                    return {
                        targetInert: targetNode.inert,
                        focusOwned: owns(document.activeElement) || Boolean(document.activeElement?.closest('.first-run-configuration-guide')),
                        describedBy: targetNode.getAttribute('aria-describedby') || '',
                        refreshAllow: refresh ? refresh.getAttribute('data-first-run-guide-allow') : null,
                        refreshInert: refresh ? refresh.inert : null,
                        deleteInert: del ? del.inert : null,
                        addTeamInert: addTeam ? addTeam.inert : null,
                        addTeamOwned: owns(addTeam),
                        scrollWidth: document.documentElement.scrollWidth - document.documentElement.clientWidth,
                    };
                }, step);
                expect(state.targetInert, `${step} target is not inert`).toBe(false);
                expect(state.focusOwned, `${step} focus stays on the target or the guide`).toBe(true);
                expect(state.describedBy, `${step} target is described by the guide`).toContain(`first-run-configuration-guide-${step}`);
                expect(state.refreshAllow).toBe('teams');
                expect(state.refreshInert, `Refresh is inert except on the Teams step (${step})`).toBe(step !== 'teams');
                expect(state.deleteInert, `Delete Department stays inert (${step})`).toBe(true);
                if (!state.addTeamOwned) expect(state.addTeamInert, `controls outside the ${step} target stay inert`).toBe(true);
                expect(state.scrollWidth).toBeLessThanOrEqual(0);
                if (step === 'components') {
                    await expect(guide.locator('.first-run-configuration-body')).toHaveText(COMPONENTS_SENTENCE);
                    await expect(page.locator('fieldset.group-editor .group-field-helper', { hasText: COMPONENTS_SENTENCE }), 'the editor says the same sentence').toHaveCount(1);
                }
                if (index < steps.length - 1) await guide.getByRole('button', { name: /^Continue/ }).click();
            }
            await page.close();
        }
    });
});
