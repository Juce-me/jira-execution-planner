const path = require('node:path');
const fs = require('node:fs');
const esbuild = require('esbuild');
const { test, expect } = require('@playwright/test');
const { appBaseUrl, installDashboardShell } = require('./epm_view_fixture');

const repoRoot = path.join(__dirname, '..', '..');
const screenshotDir = path.join(repoRoot, 'tmp', 'eng-issue-field-edits');
let harnessJs;
let dashboardCss;

test.beforeAll(() => {
    fs.mkdirSync(screenshotDir, { recursive: true });
    harnessJs = esbuild.buildSync({
        stdin: {
            sourcefile: 'issue-field-editor-harness.jsx',
            resolveDir: repoRoot,
            loader: 'jsx',
            contents: `
                import * as React from 'react';
                import { createRoot } from 'react-dom/client';
                import IssuePersonEditor from './frontend/src/issues/IssuePersonEditor.jsx';
                import StoryPointsEditor from './frontend/src/issues/StoryPointsEditor.jsx';
                import IssueTeamEditor from './frontend/src/issues/IssueTeamEditor.jsx';

                const teams = [
                    { id: 'team-a', name: 'Alpha Team' },
                    { id: 'team-b', name: 'Beta Team' },
                    { id: 'team-c', name: 'Gamma Team' },
                ];

                const people = [
                    { accountId: 'self', displayName: 'Current Person', eligibility: 'eligible' },
                    { accountId: 'inactive', displayName: 'Inactive Person', eligibility: 'ineligible', reason: 'inactive' },
                    { accountId: 'unverified', displayName: 'A Very Long Unverified Delivery Owner Person Name That Must Stay Inside The Popover', emailAddress: 'visible@example.test', eligibility: 'unverified' },
                    { accountId: 'eligible', displayName: 'Eligible Person', eligibility: 'eligible' },
                ];

                function Harness() {
                    const [personOpen, setPersonOpen] = React.useState(false);
                    const [pointsOpen, setPointsOpen] = React.useState(false);
                    const [query, setQuery] = React.useState('');
                    const [personSubmits, setPersonSubmits] = React.useState([]);
                    const [pointSubmits, setPointSubmits] = React.useState([]);
                    const [points, setPoints] = React.useState(0);
                    const [personEditable, setPersonEditable] = React.useState(true);
                    const [personLoading, setPersonLoading] = React.useState(false);
                    const [personSuggestions, setPersonSuggestions] = React.useState(null);
                    const [pointsEditable, setPointsEditable] = React.useState(true);
                    const [personSubmitting, setPersonSubmitting] = React.useState(false);
                    const [pointsSubmitting, setPointsSubmitting] = React.useState(false);
                    const [personError, setPersonError] = React.useState('');
                    const [pointsError, setPointsError] = React.useState('');
                    const [personRecovery, setPersonRecovery] = React.useState('');
                    const [pointsRecovery, setPointsRecovery] = React.useState('');
                    const [configurationChanged, setConfigurationChanged] = React.useState(false);
                    const [recoveryCalls, setRecoveryCalls] = React.useState([]);
                    const [teamOpen, setTeamOpen] = React.useState(false);
                    const [teamSubmits, setTeamSubmits] = React.useState([]);
                    const [teamEditable, setTeamEditable] = React.useState(true);
                    const metadata = {
                        editable: personEditable,
                        currentValue: { accountId: 'owner', displayName: 'Existing Owner' },
                        me: people[0],
                        mappingRevision: 'synthetic-revision',
                    };
                    window.__issueEditorHarness = { teamSubmits, setTeamEditable, personSubmits, pointSubmits, recoveryCalls, setPersonOpen, setPointsOpen, setPoints, setPersonEditable, setPersonLoading, setPersonSuggestions, setPointsEditable, setPersonSubmitting, setPointsSubmitting, setPersonError, setPointsError, setPersonRecovery, setPointsRecovery, setConfigurationChanged };
                    return <main style={{ minHeight: '1200px', padding: '24px' }}>
                        <button id="outside-target" type="button">Outside target</button>
                        <div style={{ marginTop: '24px', width: '240px' }}>
                            <IssueTeamEditor
                                issueKey="DEMO-3"
                                currentValue={{ id: 'team-b', name: 'Beta Team' }}
                                isOpen={teamOpen}
                                metadata={teamEditable
                                    ? { editable: true, currentValue: { id: 'team-b', name: 'Beta Team' }, options: teams, mappingRevision: 'synthetic-revision' }
                                    : { editable: false, currentValue: { id: 'team-b', name: 'Beta Team' }, options: [], mappingRevision: 'synthetic-revision' }}
                                error={teamEditable ? '' : 'This field is no longer editable in Jira.'}
                                onOpen={() => setTeamOpen(true)}
                                onClose={() => setTeamOpen(false)}
                                onSelect={team => { setTeamSubmits(values => [...values, team.id]); setTeamOpen(false); }}
                                useVisualViewport
                            />
                        </div>
                        <div style={{ position: 'fixed', right: '2px', bottom: '2px', display: 'flex', gap: '8px' }}>
                            <IssuePersonEditor
                                issueKey="DEMO-1"
                                field="assignee"
                                ordinaryInline={window.__inlineAssignee}
                                fieldLabel="Assignee"
                                currentValue={{ accountId: 'owner', displayName: 'Existing Owner' }}
                                isOpen={personOpen}
                                metadata={window.__inlineAssignee && personLoading ? null : metadata}
                                suggestions={personSuggestions || (query.trim() === 'zzz' ? [] : (query.trim().length >= 3 ? people : [people[0]]))}
                                loading={personLoading}
                                query={query}
                                onOpen={() => setPersonOpen(true)}
                                onClose={() => setPersonOpen(false)}
                                onSearch={setQuery}
                                onSelect={(person) => setPersonSubmits(values => [...values, person.accountId])}
                                submitting={personSubmitting}
                                error={personError}
                                recoveryMode={personRecovery}
                                configurationChanged={configurationChanged}
                                jiraUrl="https://jira.example"
                                onReload={async () => { setRecoveryCalls(values => [...values, 'reload']); setPersonRecovery(''); }}
                                onCheckJira={async () => { setRecoveryCalls(values => [...values, 'check-person']); setConfigurationChanged(true); }}
                                triggerClassName="task-assignee"
                                useVisualViewport
                            />
                            <StoryPointsEditor
                                issueKey="DEMO-2"
                                currentValue={points}
                                isOpen={pointsOpen}
                                metadata={{ editable: pointsEditable, currentValue: points, mappingRevision: 'synthetic-revision' }}
                                onOpen={() => setPointsOpen(true)}
                                onClose={() => setPointsOpen(false)}
                                onSubmit={(value) => { setPointSubmits(values => [...values, value]); setPoints(value); return { value }; }}
                                submitting={pointsSubmitting}
                                error={pointsError}
                                recoveryMode={pointsRecovery}
                                configurationChanged={configurationChanged}
                                jiraUrl="https://jira.example"
                                onReload={async () => { setRecoveryCalls(values => [...values, 'reload-points']); setPointsRecovery(''); }}
                                onCheckJira={async () => { setRecoveryCalls(values => [...values, 'check-points']); setConfigurationChanged(true); }}
                                triggerClassName="task-inline-sp"
                                useVisualViewport
                            />
                        </div>
                    </main>;
                }
                createRoot(document.getElementById('root')).render(<Harness />);
            `,
        },
        bundle: true,
        write: false,
        format: 'iife',
        loader: { '.css': 'empty' },
        define: { 'process.env.NODE_ENV': '"test"' },
    }).outputFiles[0].text;
    dashboardCss = esbuild.buildSync({
        entryPoints: [path.join(repoRoot, 'frontend', 'src', 'styles', 'dashboard.css')],
        bundle: true,
        write: false,
    }).outputFiles[0].text;
});

async function mountHarness(page, viewport) {
    await page.setViewportSize(viewport);
    await installDashboardShell(page);
    await page.route('**/frontend/dist/dashboard.js', route => route.fulfill({
        status: 200,
        contentType: 'application/javascript',
        body: harnessJs,
    }));
    await page.route('**/frontend/dist/dashboard.css', route => route.fulfill({
        status: 200,
        contentType: 'text/css',
        body: dashboardCss,
    }));
    await page.goto(appBaseUrl);
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important}' });
}

async function expectInsideViewport(locator, viewport) {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    expect(box.x).toBeGreaterThanOrEqual(7);
    expect(box.y).toBeGreaterThanOrEqual(7);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width - 7);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height - 7);
}

for (const viewport of [{ width: 1440, height: 900 }]) {
    test(`person combobox is bounded and keyboard accessible at ${viewport.width}x${viewport.height}`, async ({ page }) => {
        await mountHarness(page, viewport);
        await page.evaluate(() => {
            const viewportApi = window.visualViewport;
            window.__visualViewportListeners = { added: 0, removed: 0 };
            if (!viewportApi) return;
            const add = viewportApi.addEventListener.bind(viewportApi);
            const remove = viewportApi.removeEventListener.bind(viewportApi);
            viewportApi.addEventListener = (type, listener, options) => {
                if (type === 'resize' || type === 'scroll') window.__visualViewportListeners.added += 1;
                return add(type, listener, options);
            };
            viewportApi.removeEventListener = (type, listener, options) => {
                if (type === 'resize' || type === 'scroll') window.__visualViewportListeners.removed += 1;
                return remove(type, listener, options);
            };
        });
        const trigger = page.getByRole('combobox', { name: 'Assignee: Existing Owner' });
        const closedTriggerHeight = await trigger.evaluate(element => element.getBoundingClientRect().height);
        await trigger.click();
        const input = page.getByRole('combobox', { name: 'Search Assignee' });
        await expect(page.locator('.issue-person-editor-menu .component-search-input')).toHaveCount(0);
        await expect(input).toBeFocused();
        await expect(input).toBeEditable();
        await expect.poll(() => input.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([0, 'Existing Owner'.length]);
        await expect(input).toHaveAttribute('aria-expanded', 'true');
        await expect(page.getByRole('option', { name: /Current Person/ })).toBeVisible();
        await expect(page.getByText(/Type at least 3 characters/)).toBeVisible();
        await expectInsideViewport(page.locator('.issue-person-editor-menu'), viewport);
        expect(await input.evaluate(element => element.getBoundingClientRect().height)).toBe(closedTriggerHeight);

        await input.fill('zzz');
        await expect(page.getByText(/No people found/)).toBeVisible();

        await input.fill('Person');
        await expect(page.getByRole('option', { name: /Inactive Person/ })).toBeDisabled();
        await input.press('ArrowDown');
        const unverifiedId = await page.getByRole('option', { name: /Long Unverified/ }).getAttribute('id');
        await expect(input).toHaveAttribute('aria-activedescendant', unverifiedId);
        await page.screenshot({ path: path.join(screenshotDir, `person-after-${viewport.width}x${viewport.height}.png`) });
        await input.press('Enter');
        await input.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['unverified']);

        await page.evaluate(() => window.__issueEditorHarness.setPersonOpen(true));
        await expect(input).toBeFocused();
        await input.press('Escape');
        await expect(page.getByRole('combobox', { name: 'Assignee: Existing Owner' })).toBeFocused();
        await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
        await page.getByRole('button', { name: 'Outside target' }).click();
        await expect(page.locator('.issue-person-editor-menu')).toHaveCount(0);
        await expect(page.getByRole('combobox', { name: 'Assignee: Existing Owner' })).toBeFocused();
        await expect.poll(() => page.evaluate(() => {
            const counts = window.__visualViewportListeners;
            return counts.added > 0 && counts.added === counts.removed;
        })).toBe(true);
    });
}

test('typing selects a matching person instead of Me and Enter uses that suggestion', async ({ page }) => {
    await mountHarness(page, { width: 1440, height: 900 });
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    const input = page.getByRole('combobox', { name: 'Search Assignee' });
    await input.pressSequentially('Eligible');
    await expect(input).toHaveValue('Eligible');
    await page.screenshot({ path: path.join(screenshotDir, 'person-query-match.png') });
    const match = page.getByRole('option', { name: 'Eligible Person', exact: true });
    await expect(match).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('option', { name: /Current Person/ })).toHaveCount(0);
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['eligible']);
});

test('email matching, no-match typing and clearing preserve safe keyboard selection', async ({ page }) => {
    await mountHarness(page, { width: 1440, height: 900 });
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    const input = page.getByRole('combobox', { name: 'Search Assignee' });
    await input.fill('VISIBLE@');
    await expect(page.getByRole('option', { name: /Long Unverified/ })).toHaveAttribute('aria-selected', 'true');
    await input.fill('zzz');
    await expect(input).not.toHaveAttribute('aria-activedescendant');
    await expect(page.getByRole('option')).toHaveCount(0);
    await page.screenshot({ path: path.join(screenshotDir, 'person-no-results.png') });
    await input.press('ArrowDown');
    await input.press('ArrowUp');
    await expect(input).not.toHaveAttribute('aria-activedescendant');
    await input.press('Enter');
    expect(await page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual([]);
    await input.fill('');
    await expect(page.getByRole('option', { name: /Current Person/ })).toHaveAttribute('aria-selected', 'true');
});

for (const navigation of ['pointer', 'keyboard']) {
    test(`explicit ${navigation} suggestion survives refreshed results until typing resumes`, async ({ page }) => {
        await mountHarness(page, { width: 1440, height: 900 });
        const people = [
            { accountId: 'one', displayName: 'New One', eligibility: 'eligible' },
            { accountId: 'two', displayName: 'New Two', eligibility: 'eligible' },
        ];
        await page.evaluate(values => window.__issueEditorHarness.setPersonSuggestions(values), people);
        await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
        const input = page.getByRole('combobox', { name: 'Search Assignee' });
        await input.fill('New');
        await expect(page.getByRole('option', { name: 'New One' })).toHaveAttribute('aria-selected', 'true');
        const chosen = page.getByRole('option', { name: 'New Two' });
        if (navigation === 'pointer') {
            await chosen.hover();
            await page.mouse.move(20, 20);
        } else {
            await input.press('ArrowDown');
        }
        await expect(chosen).toHaveAttribute('aria-selected', 'true');
        await page.evaluate(values => window.__issueEditorHarness.setPersonSuggestions(values), [
            { accountId: 'three', displayName: 'New Three', eligibility: 'eligible' }, people[1], people[0],
        ]);
        await expect(chosen).toHaveAttribute('aria-selected', 'true');
        expect(await page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual([]);
        await page.screenshot({ path: path.join(screenshotDir, `person-preserved-${navigation}.png`) });
        // Even continuing with whitespace resets the explicit choice before the next response.
        await input.press('End');
        await input.pressSequentially(' ');
        await expect(page.getByRole('option', { name: 'New Three' })).toHaveAttribute('aria-selected', 'true');
        await input.fill('New Two');
        await expect(chosen).toHaveAttribute('aria-selected', 'true');
        await input.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['two']);
    });
}

test('Enter commits the explicit suggestion after results reorder', async ({ page }) => {
    await mountHarness(page, { width: 1440, height: 900 });
    const people = [
        { accountId: 'one', displayName: 'New One', eligibility: 'eligible' },
        { accountId: 'two', displayName: 'New Two', eligibility: 'eligible' },
    ];
    await page.evaluate(values => window.__issueEditorHarness.setPersonSuggestions(values), people);
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    const input = page.getByRole('combobox', { name: 'Search Assignee' });
    await input.fill('New');
    await input.press('ArrowDown');
    await expect(page.getByRole('option', { name: 'New Two' })).toHaveAttribute('aria-selected', 'true');
    await page.evaluate(values => window.__issueEditorHarness.setPersonSuggestions(values), [people[1], people[0]]);
    await expect(page.getByRole('option').first()).toHaveText('New Two');
    await expect(input).toHaveAttribute('aria-activedescendant', await page.getByRole('option', { name: 'New Two' }).getAttribute('id'));
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['two']);
});

test('delayed metadata selects the existing text and delayed search results select the match', async ({ page }) => {
    await mountHarness(page, { width: 1440, height: 900 });
    await page.evaluate(() => window.__issueEditorHarness.setPersonLoading(true));
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    const input = page.getByRole('combobox', { name: 'Search Assignee' });
    await expect(input).toBeDisabled();
    await page.evaluate(() => {
        window.__issueEditorHarness.setPersonLoading(false);
        window.__issueEditorHarness.setPersonSuggestions([]);
    });
    await expect(input).toBeEnabled();
    await expect(input).toBeFocused();
    await expect.poll(() => input.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([0, 'Existing Owner'.length]);
    await input.pressSequentially('New');
    await expect(input).not.toHaveAttribute('aria-activedescendant');
    await page.evaluate(() => window.__issueEditorHarness.setPersonSuggestions([
        { accountId: 'new-person', displayName: 'New Person', eligibility: 'eligible' },
    ]));
    await expect(page.getByRole('option', { name: 'New Person' })).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => input.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([3, 3]);
    await input.press('Escape');
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    await expect(input).toHaveValue('Existing Owner');
    await expect.poll(() => input.evaluate(element => [element.selectionStart, element.selectionEnd])).toEqual([0, 'Existing Owner'.length]);
    await page.screenshot({ path: path.join(screenshotDir, 'person-existing-selected.png') });
});

for (const viewport of [{ width: 1440, height: 900 }]) {
    test(`team combobox filters, saves on Enter and cancels on Escape at ${viewport.width}x${viewport.height}`, async ({ page }) => {
        await mountHarness(page, viewport);
        const trigger = page.getByRole('combobox', { name: 'Team: Beta Team' });
        await trigger.click();
        const input = page.getByRole('combobox', { name: 'Search Team' });
        await expect(input).toBeFocused();
        await expect(input).toHaveValue('Beta Team');
        // Minimal chrome: options only, no filter box and no Cancel button.
        await expect(page.locator('.issue-person-editor-menu input')).toHaveCount(0);
        await expect(page.locator('.issue-person-editor-menu').getByRole('button', { name: /cancel/i })).toHaveCount(0);
        await expect(page.getByRole('option')).toHaveCount(3);
        await expect(page.getByRole('option', { name: /Beta Team \(current\)/ })).toHaveAttribute('aria-selected', 'true');
        const optionHeights = await page.getByRole('option').evaluateAll(nodes => nodes.map(node => Math.round(node.getBoundingClientRect().height)));
        // Shared option rows differ only by the 1px dashed separator; a wrapped current marker would add a whole line.
        expect(Math.max(...optionHeights) - Math.min(...optionHeights)).toBeLessThanOrEqual(1);
        await expectInsideViewport(page.locator('.issue-person-editor-menu'), viewport);
        const panelBox = await page.locator('.issue-person-editor-menu').boundingBox();
        expect(panelBox.height).toBeLessThan(140);
        await page.screenshot({ path: path.join(screenshotDir, `team-open-${viewport.width}x${viewport.height}.png`) });

        await input.press('Escape');
        await expect(page.locator('.issue-person-editor-menu')).toHaveCount(0);
        await expect(page.getByRole('combobox', { name: 'Team: Beta Team' })).toBeFocused();
        expect(await page.evaluate(() => window.__issueEditorHarness.teamSubmits)).toEqual([]);

        await trigger.click();
        await input.press('ArrowDown');
        await input.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.teamSubmits)).toEqual(['team-c']);

        await trigger.click();
        await input.press('Enter');
        await expect(page.locator('.issue-person-editor-menu')).toHaveCount(0);
        expect(await page.evaluate(() => window.__issueEditorHarness.teamSubmits)).toEqual(['team-c']);

        await trigger.click();
        await input.fill('alp');
        await expect(page.getByRole('option')).toHaveCount(1);
        await input.press('Enter');
        await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.teamSubmits)).toEqual(['team-c', 'team-a']);

        await trigger.click();
        await input.fill('zzz');
        await expect(page.getByText('No matching Teams.')).toBeVisible();
        await input.press('Enter');
        await page.getByRole('button', { name: 'Outside target' }).click();
        await expect(page.locator('.issue-person-editor-menu')).toHaveCount(0);
        expect(await page.evaluate(() => window.__issueEditorHarness.teamSubmits)).toEqual(['team-c', 'team-a']);
    });
}

test('team editor shows a single note and keeps Escape working when Jira does not allow editing', async ({ page }) => {
    await mountHarness(page, { width: 1440, height: 900 });
    await page.evaluate(() => window.__issueEditorHarness.setTeamEditable(false));
    await page.getByRole('combobox', { name: 'Team: Beta Team' }).click();
    const input = page.getByRole('combobox', { name: 'Search Team' });
    await expect(input).toBeFocused();
    await expect(input).not.toBeEditable();
    const menu = page.locator('.issue-person-editor-menu');
    await expect(menu.getByRole('alert')).toHaveText('This field is no longer editable in Jira.');
    await expect(menu.locator('input, button, [role="listbox"]')).toHaveCount(0);
    await page.screenshot({ path: path.join(screenshotDir, 'team-not-editable.png') });
    await input.press('Escape');
    await expect(menu).toHaveCount(0);
});

test('person editor preserves the current value until typing and keeps failed changes out of the field', async ({ page }) => {
    await mountHarness(page, { width: 1440, height: 900 });
    const trigger = page.getByRole('combobox', { name: 'Assignee: Existing Owner' });
    const closedValue = await trigger.evaluate(element => {
        const style = getComputedStyle(element);
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        context.font = style.font;
        return {
            value: element.value,
            available: element.clientWidth,
            required: context.measureText(element.value).width,
            scrollLeft: element.scrollLeft,
        };
    });
    expect(closedValue.value).toBe('Existing Owner');
    expect(closedValue.available).toBeGreaterThanOrEqual(closedValue.required);
    expect(closedValue.scrollLeft).toBe(0);
    await trigger.click();

    const input = page.getByRole('combobox', { name: 'Search Assignee' });
    await expect(input).toHaveValue('Existing Owner');
    await expect(input).toBeFocused();
    await expect(input).toHaveCSS('color', 'rgb(212, 136, 6)');
    await expect(input).toHaveCSS('border-top-width', '0px');
    await expect(input).toHaveCSS('border-right-width', '0px');
    await expect(input).toHaveCSS('border-bottom-width', '1px');
    await expect(input).toHaveCSS('border-left-width', '0px');
    await expect(page.getByText('Jira will verify access when selected.')).toHaveCount(0);

    await input.press('a');
    await expect(input).toHaveValue('a');
    await input.fill('Eligible');
    await page.getByRole('option', { name: /Eligible Person/ }).click();
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['eligible']);

    await page.evaluate(() => window.__issueEditorHarness.setPersonError('Jira rejected this field value.'));
    await expect(input).toHaveValue('Existing Owner');
    await expect.poll(() => input.evaluate(element => element.scrollLeft)).toBe(0);
    await expect(page.getByRole('alert', { name: 'Assignee error' })).toContainText('Jira rejected this field value.');
    await page.screenshot({ path: path.join(screenshotDir, 'person-current-value-and-error-1440x900.png') });
});

test('story points stays inline, rejects blank, saves Enter once, and discards on blur', async ({ page }) => {
    await mountHarness(page, { width: 1280, height: 900 });
    const input = page.getByRole('textbox', { name: 'Story Points' });
    await expect(page.getByRole('dialog', { name: 'Edit Story Points' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Save Story Points' })).toHaveCount(0);
    await input.click();
    await expect(input).toBeFocused();
    await expect(input).toBeEditable();
    await expect(input).toHaveValue('0');
    await expect(input).toHaveCSS('min-width', '23px');
    expect(await input.evaluate(element => {
        const inputStyle = getComputedStyle(element);
        const slotStyle = getComputedStyle(element.parentElement);
        return ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing']
            .every(property => inputStyle[property] === slotStyle[property]);
    })).toBe(true);
    await input.fill('');
    await input.press('Enter');
    await expect(page.locator('.story-points-editor-feedback')).toContainText('non-negative number');
    expect(await page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([]);

    await input.fill('2.0');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([2]);
    await expect(input).toHaveValue('2');

    await input.click();
    await expect(input).toBeEditable();
    await input.fill('2');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([2]);

    await input.click();
    await input.fill('3');
    await page.getByRole('button', { name: 'Outside target' }).click();
    await expect(input).toHaveValue('2');
    expect(await page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([2]);
});

test('story points accept two decimals, round a third half-up before saving, reject negatives and cancel on Escape', async ({ page }) => {
    await mountHarness(page, { width: 1280, height: 900 });
    const input = page.getByRole('textbox', { name: 'Story Points' });
    const submits = () => page.evaluate(() => window.__issueEditorHarness.pointSubmits);
    await input.click();
    await expect(input).toBeEditable();
    await input.fill('0.75');
    await input.press('Enter');
    await expect.poll(submits).toEqual([0.75]);
    await expect(input).toHaveValue('0.75');
    await expect(input).toHaveAttribute('aria-invalid', 'false');

    await input.click();
    await expect(input).toBeEditable();
    await input.fill('0.755');
    await input.press('Enter');
    await expect.poll(submits).toEqual([0.75, 0.76]);
    await expect(input).toHaveValue('0.76');

    await input.click();
    await expect(input).toBeEditable();
    await input.fill('-1');
    await input.press('Enter');
    await expect(page.locator('.story-points-editor-feedback')).toHaveText('Enter a non-negative number.');
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await input.press('Escape');
    await expect(input).toHaveValue('0.76');
    await expect(page.locator('.story-points-editor-feedback')).toHaveCount(0);
    expect(await submits()).toEqual([0.75, 0.76]);
});

test('missing Jira Story Points render as 0 in the inline input', async ({ page }) => {
    await mountHarness(page, { width: 1280, height: 900 });
    await page.evaluate(() => window.__issueEditorHarness.setPoints(null));
    const input = page.getByRole('textbox', { name: 'Story Points' });
    const unit = page.locator('.story-points-editor-unit');
    await expect(input).toHaveValue('0');
    await expect(unit).toHaveText('SP');
    await expect(unit).toHaveCSS('margin-left', '2px');
    expect(await unit.evaluate(element => getComputedStyle(element).color))
        .not.toBe(await input.evaluate(element => getComputedStyle(element).color));
    await page.screenshot({ path: path.join(screenshotDir, 'story-points-unit-desktop.png') });
});

test('editors fail closed before editable metadata and allow retry after a rejected save', async ({ page }) => {
    await mountHarness(page, { width: 1280, height: 900 });
    await page.evaluate(() => {
        window.__issueEditorHarness.setPersonEditable(false);
        window.__issueEditorHarness.setPointsEditable(false);
        window.__issueEditorHarness.setPersonOpen(true);
    });
    const personInput = page.getByRole('combobox', { name: 'Search Assignee' });
    await expect(personInput).toBeDisabled();
    await expect(page.getByRole('option', { name: /Current Person/ })).toBeDisabled();
    expect(await page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual([]);

    await page.evaluate(() => window.__issueEditorHarness.setPersonEditable(true));
    await expect(personInput).toBeEnabled();
    await personInput.fill('Person');
    await page.getByRole('option', { name: /Eligible Person/ }).click();
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['eligible']);
    await page.evaluate(() => {
        window.__issueEditorHarness.setPersonSubmitting(true);
        window.__issueEditorHarness.setPersonSubmitting(false);
        window.__issueEditorHarness.setPersonError('Jira rejected this field value.');
    });
    await page.getByRole('option', { name: /Long Unverified/ }).click();
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['eligible', 'unverified']);

    await page.evaluate(() => window.__issueEditorHarness.setPointsOpen(true));
    const pointsInput = page.getByRole('textbox', { name: 'Story Points' });
    await expect(pointsInput).toHaveAttribute('readonly', '');
    await page.evaluate(() => window.__issueEditorHarness.setPointsEditable(true));
    await expect(pointsInput).toBeEditable();
    await pointsInput.fill('3');
    await pointsInput.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([3]);
    await page.evaluate(() => {
        window.__issueEditorHarness.setPointsOpen(true);
        window.__issueEditorHarness.setPointsSubmitting(true);
        window.__issueEditorHarness.setPointsSubmitting(false);
        window.__issueEditorHarness.setPointsError('Jira rejected this field value.');
    });
    await expect(pointsInput).toBeEditable();
    await pointsInput.fill('4');
    await pointsInput.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([3, 4]);
});

test('person recovery stays explicit while inline Story Points recovery runs without extra controls', async ({ page }) => {
    await mountHarness(page, { width: 1280, height: 900 });
    await page.evaluate(() => {
        window.__issueEditorHarness.setPersonOpen(true);
        window.__issueEditorHarness.setPersonError('This field changed in Jira.');
        window.__issueEditorHarness.setPersonRecovery('reload');
    });
    const personInput = page.getByRole('combobox', { name: 'Search Assignee' });
    await expect(personInput).toBeDisabled();
    const personOption = page.getByRole('option', { name: /Current Person/ });
    await expect(personOption).toBeDisabled();
    await personOption.dispatchEvent('click');
    expect(await page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual([]);
    await page.getByRole('button', { name: 'Reload' }).click();
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.recoveryCalls)).toEqual(['reload']);
    await expect(personInput).toBeFocused();
    await expect(personInput).toBeEnabled();
    await personOption.click();
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['self']);

    await page.evaluate(() => {
        window.__issueEditorHarness.setPersonOpen(false);
        window.__issueEditorHarness.setPointsOpen(true);
        window.__issueEditorHarness.setPointsError('Jira may have received the change.');
        window.__issueEditorHarness.setPointsRecovery('check_jira');
    });
    const pointsInput = page.getByRole('textbox', { name: 'Story Points' });
    await expect(pointsInput).toHaveAttribute('readonly', '');
    expect(await page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([]);
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.recoveryCalls)).toEqual(['reload', 'check-points']);
    await expect(pointsInput).toHaveAttribute('title', 'Jira field configuration changed. Review the issue in Jira before trying again.');
    expect(await page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([]);
    await page.evaluate(() => window.__issueEditorHarness.setPointsRecovery(''));
    await expect(pointsInput).toBeEditable();
    await pointsInput.fill('3');
    await pointsInput.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.pointSubmits)).toEqual([3]);
});

test('ordinary Assignee accepts early keyboard selection and keeps the chosen ID through metadata', async ({ page }) => {
    await page.addInitScript(() => { window.__inlineAssignee = true; });
    await mountHarness(page, { width: 1440, height: 900 });
    const options = [{ accountId: 'one', displayName: 'Alex One' }, { accountId: 'two', displayName: 'Alex Two' }];
    await page.evaluate(values => {
        window.__issueEditorHarness.setPersonLoading(true);
        window.__issueEditorHarness.setPersonSuggestions(values);
    }, options);
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    const input = page.getByRole('combobox', { name: 'Search Assignee' });
    await expect(input).toBeEditable();
    await input.pressSequentially('Al');
    await expect(input).toHaveValue('Al');
    await input.press('ArrowDown');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['two']);
    await input.press('Escape');
    await page.getByRole('combobox', { name: 'Assignee: Existing Owner' }).click();
    await input.fill('Alex');
    await input.press('ArrowDown');
    await page.evaluate(values => {
        window.__issueEditorHarness.setPersonLoading(false);
        window.__issueEditorHarness.setPersonSuggestions(values.reverse());
    }, options);
    await expect(input).toHaveValue('Alex');
    await expect(page.getByRole('option', { name: 'Alex Two' })).toHaveAttribute('aria-selected', 'true');
    await input.press('Enter');
    await expect.poll(() => page.evaluate(() => window.__issueEditorHarness.personSubmits)).toEqual(['two', 'two']);
});
