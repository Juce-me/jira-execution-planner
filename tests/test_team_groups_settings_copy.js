const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Markup probes for the Department editor's Department, Teams, Data and Delete sections (plan
// DONE-department-editor-layout-copy-clarity, Task 3). TeamGroupsSettings is rendered with the reference props
// (tests/fixtures/departmentEditorReference.mjs) through a server render, so every visible sentence is asserted
// as text rather than as a title or aria attribute.
const componentPath = path.join(__dirname, '../frontend/src/settings/TeamGroupsSettings.jsx');
const fixturePath = path.join(__dirname, 'fixtures/departmentEditorReference.mjs');

let loaded;
function load() {
    loaded = loaded || (async () => {
        const code = (await esbuild.build({
            entryPoints: [componentPath], bundle: true, write: false, format: 'cjs', platform: 'node',
            external: ['react', 'react-dom'], loader: { '.jsx': 'jsx' },
        })).outputFiles[0].text;
        const module = { exports: {} };
        new Function('module', 'exports', 'require', code)(module, module.exports, require);
        const fixture = await import(pathToFileURL(fixturePath).href);
        return { Component: module.exports.default, fixture };
    })();
    return loaded;
}

async function render(overrides = {}) {
    const { Component, fixture } = await load();
    return renderToStaticMarkup(React.createElement(Component, fixture.referenceDepartmentEditorProps(overrides)));
}

// The visible text of the markup: tags dropped, entities decoded, whitespace collapsed.
function visibleText(markup) {
    return markup
        .replace(/<[^>]+>/g, ' ')
        .replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
        .replace(/\s+/g, ' ');
}

const count = (haystack, needle) => haystack.split(needle).length - 1;

// Chips are counted above the Components section, which owns the chips after it: Team chips wrap like theirs.
const teamChipCount = (markup) => count(markup.slice(0, markup.indexOf('data-first-run-guide-target="components"')), 'class="selected-team-chip is-wrapping"');

test('the regrouped sections drop the Advanced disclosure, the Configure board block and the title-only hints', async () => {
    const markup = await render();
    assert.doesNotMatch(markup, /<details/);
    assert.doesNotMatch(markup, /group-advanced/);
    assert.doesNotMatch(visibleText(markup), /Configure board/);
    assert.doesNotMatch(markup, /Scoped to sprint/);
    assert.doesNotMatch(markup, /is-capped/);
    assert.doesNotMatch(markup, /Not in the selected sprint/);
});

test('the Department section says what the visibility and Duplicate controls affect', async () => {
    const text = visibleText(await render());
    assert.ok(text.includes('Show in Department selector'));
    assert.ok(text.includes('Only affects your own Department menu.'));
    assert.ok(text.includes('Creates a new Department with a copy of these settings.'));
    assert.ok(!visibleText(await render({ personalGroupPreferencesEnabled: false })).includes('Only affects your own Department menu.'));
});

test('the favorite Department keeps its recorded always-shown helper beside the new one', async () => {
    const { fixture } = await load();
    const text = visibleText(await render({ favoriteGroupDraftId: fixture.REFERENCE_DEPARTMENT_ID }));
    assert.ok(text.includes('Favorite Departments are always shown.'));
    assert.ok(text.includes('Only affects your own Department menu.'));
});

test('a Department without scope shows why its heart is disabled; Components alone are scope', async () => {
    const { fixture } = await load();
    const blank = fixture.referenceDepartment({
        id: 'blank', name: 'New Department', teamIds: [], missingInfoComponents: [], excludedCapacityEpics: [],
        adHocCapacityEpics: [], allocationTypes: [],
    });
    const departments = fixture.referenceDepartments();
    const withBlank = [...departments, blank];
    const markupBlank = await render({ filteredGroupDrafts: withBlank, groupDraft: { groups: withBlank, defaultGroupId: '' } });
    assert.equal(count(visibleText(markupBlank), 'Add Teams, Components or Allocation values first'), 1);
    assert.match(markupBlank, /class="group-list-star"[^>]*disabled=""[^>]*>♡<\/button>/);

    const componentsOnly = fixture.referenceDepartment({
        id: 'comp', name: 'Components only', teamIds: [], excludedCapacityEpics: [], adHocCapacityEpics: [],
        allocationTypes: [],
    });
    const list = [...departments, componentsOnly];
    const markupScoped = await render({ filteredGroupDrafts: list, groupDraft: { groups: list, defaultGroupId: '' } });
    assert.ok(!visibleText(markupScoped).includes('Add Teams, Components or Allocation values first'));
});

test('the Teams section names its purpose, count, search list and every selected Team', async () => {
    const markup = await render();
    const text = visibleText(markup);
    assert.ok(text.includes('Teams 8 of 12'));
    assert.ok(text.includes('Teams whose Jira work belongs to this Department. Maximum 12.'));
    assert.ok(text.includes('Search list: 12 Teams, cached 2 minutes ago. Teams already used by another Department are not offered.'));
    assert.equal(teamChipCount(markup), 8, 'every selected Team shows as a chip');
    assert.equal(count(markup, 'data-first-run-guide-target="teams"'), 1);
    assert.equal(count(markup, 'data-onboarding-target="configuration-team-add"'), 1);
    assert.equal(count(markup, 'data-first-run-guide-allow'), 0, 'the guide allow flag is only set while the first-run guide is active');
});

test('Refresh teams renders once inside the Teams section, or at the pane top when no Department is active', async () => {
    const { fixture } = await load();
    const active = await render({ firstRunConfigurationActive: true });
    assert.equal(count(active, 'aria-label="Refresh teams"'), 1);
    assert.equal(count(active, 'data-first-run-guide-allow="teams"'), 1);
    assert.equal(count(visibleText(active), 'Search list:'), 1);
    const inSection = active.indexOf('data-first-run-guide-target="teams"');
    assert.ok(active.indexOf('aria-label="Refresh teams"') > inSection, 'with a Department the tools line sits inside the Teams section');

    const none = await render({ activeGroupDraft: null, groupDraft: { groups: [], defaultGroupId: '' }, filteredGroupDrafts: [] });
    assert.equal(count(none, 'aria-label="Refresh teams"'), 1);
    assert.equal(count(visibleText(none), 'Search list:'), 1);
    assert.equal(count(none, 'data-first-run-guide-target="teams"'), 0);
    assert.ok(fixture.REFERENCE_TEAMS.length === 12);
});

test('the Sprint-gated sentence shows only when the Team list is Sprint-gated', async () => {
    const sentence = 'Teams not in the selected Sprint are listed but cannot be added.';
    assert.ok(!visibleText(await render()).includes(sentence));
    assert.ok(visibleText(await render({ sprintGated: true })).includes(sentence));
});

test('catalog states and the reason Refresh is disabled are visible text', async () => {
    assert.ok(visibleText(await render({ loadingTeams: true })).includes('Loading teams...'));
    const waiting = await render({ teamCatalogCanRefresh: false, teamCatalogReady: false });
    assert.ok(visibleText(waiting).includes('Waiting for Sprint data...'));
    assert.match(waiting, /aria-label="Refresh teams"[^>]*disabled=""/);
    const waitingReady = await render({ teamCatalogCanRefresh: false });
    assert.ok(visibleText(waitingReady).includes('Waiting for Sprint data...'), 'a disabled Refresh always explains itself');
    assert.ok(visibleText(await render({ teamCatalogReady: false })).includes('Refresh teams to add teams.'));
    const calm = visibleText(await render());
    assert.ok(!calm.includes('Loading teams...') && !calm.includes('Waiting for Sprint data...'));
});

test('Team results say when they are capped, empty, gated or waiting for membership', async () => {
    const { fixture } = await load();
    const open = { teamSearchOpen: { [fixture.REFERENCE_DEPARTMENT_ID]: true }, activeTeamQuery: 'a' };
    const rows = Array.from({ length: 10 }, (_, index) => ({ id: `team-r${index}`, name: `Result ${index}`, canAdd: true, availableInSprint: true }));
    const capped = visibleText(await render({ ...open, activeTeamResultsLimited: rows, activeTeamResultCount: 14 }));
    assert.ok(capped.includes('Showing 10 of 14, keep typing to narrow.'));
    const uncapped = visibleText(await render({ ...open, activeTeamResultsLimited: rows, activeTeamResultCount: rows.length }));
    assert.ok(!uncapped.includes('keep typing to narrow'));
    assert.ok(visibleText(await render({ ...open, activeTeamResultsLimited: [], activeTeamResultCount: 0 }))
        .includes('No Teams found, or already used by another Department.'));
    const waiting = await render({
        ...open, sprintGated: true, activeTeamResultCount: 1,
        activeTeamResultsLimited: [{ id: 'team-09', name: 'Island', canAdd: false, availableInSprint: null }],
    });
    assert.ok(visibleText(waiting).includes('Wait for team membership to load'));
    const outside = await render({
        ...open, sprintGated: true, activeTeamResultCount: 1,
        activeTeamResultsLimited: [{ id: 'team-09', name: 'Island', canAdd: false, availableInSprint: false }],
    });
    assert.doesNotMatch(outside, /title="Not in the selected sprint"/);
    assert.ok(!visibleText(outside).includes('Wait for team membership to load'));
});

test('exactly 12 Teams replace the search input with the cap sentence and hide no chip', async () => {
    const { fixture } = await load();
    const twelve = fixture.referenceDepartment({ teamIds: fixture.REFERENCE_TEAMS.map((team) => team.id) });
    const departments = [twelve, ...fixture.referenceDepartments().slice(1)];
    const markup = await render({ activeGroupDraft: twelve, filteredGroupDrafts: departments, groupDraft: { groups: departments, defaultGroupId: '' } });
    const text = visibleText(markup);
    assert.ok(text.includes('Teams 12 of 12'));
    assert.ok(text.includes('12 of 12 Teams selected.'));
    assert.doesNotMatch(markup, /placeholder="Search teams to add\.\.\."/);
    assert.equal(count(markup, 'data-onboarding-target="configuration-team-add"'), 0);
    assert.equal(teamChipCount(markup), 12);
    assert.ok(!text.includes('Limit reached'));
});

test('the empty Teams text names Components, and Allocation values only where that section is shown', async () => {
    const { fixture } = await load();
    const empty = fixture.referenceDepartment({ teamIds: [], missingInfoComponents: [], allocationTypes: [] });
    const base = { activeGroupDraft: empty, filteredGroupDrafts: [empty], groupDraft: { groups: [empty], defaultGroupId: '' } };
    const shown = visibleText(await render({ ...base, promoted: true }));
    assert.ok(shown.includes("Add Teams or Components to scope this Department's work or DELIVERY Allocation values"));
    const hidden = visibleText(await render({ ...base, promoted: false }));
    assert.ok(hidden.includes("Add Teams or Components to scope this Department's work"));
    assert.ok(!hidden.includes('DELIVERY Allocation values'));
    const saved = fixture.referenceDepartment({
        teamIds: [], missingInfoComponents: [], allocationTypes: [{ value: 'Operations', type: 'tech' }],
    });
    const savedText = visibleText(await render({
        activeGroupDraft: saved, filteredGroupDrafts: [saved], groupDraft: { groups: [saved], defaultGroupId: '' }, promoted: false,
    }));
    assert.ok(savedText.includes("Add Teams or Components to scope this Department's work or DELIVERY Allocation values"),
        'saved Allocation values keep the section, and its sentence, in view');
});

test('the DELIVERY Allocation section renders for a promoted workspace or when the Department holds values', async () => {
    const { fixture } = await load();
    const props = (department, extra) => ({
        activeGroupDraft: department, filteredGroupDrafts: [department], groupDraft: { groups: [department], defaultGroupId: '' }, ...extra,
    });
    const empty = fixture.referenceDepartment({ allocationTypes: [] });
    const none = await render(props(empty, { promoted: false }));
    assert.ok(!none.includes('data-allocation-types'), 'unpromoted with no values renders no Allocation section');
    assert.ok(!visibleText(none).includes('DELIVERY Allocation'));
    const stored = fixture.referenceDepartment({ allocationTypes: [{ value: 'Operations', type: 'tech' }] });
    const kept = await render(props(stored, { promoted: false }));
    assert.ok(kept.includes('data-allocation-types'), 'unpromoted with a stored value keeps the section');
    assert.match(kept, /Remove tech value Operations/);
    const promoted = await render(props(empty, { promoted: true }));
    assert.ok(promoted.includes('data-allocation-types'));
    assert.match(promoted, /<input[^>]*aria-label="Search Allocation values"/);
    const noSource = await render(props(empty, { promoted: true, savedWorkConfigurations: null }));
    assert.ok(visibleText(noSource).includes('Ask an administrator to save the DELIVERY Allocation field'));
    const loading = await render(props(stored, { promoted: true, savedWorkConfigurations: null, bundleLoading: true }));
    assert.ok(!visibleText(loading).includes('Ask an administrator'), 'the administrator sentence is held back while the bundle loads');
    assert.match(loading, /Remove tech value Operations/);
});

test('a Department with no Teams but Components keeps the heart enabled and the scope-aware empty text', async () => {
    const { fixture } = await load();
    const components = fixture.referenceDepartment({ teamIds: [], allocationTypes: [] });
    const markup = await render({
        activeGroupDraft: components, filteredGroupDrafts: [components], groupDraft: { groups: [components], defaultGroupId: '' },
    });
    assert.match(markup, /class="group-list-star"(?![^>]*disabled)/);
    assert.ok(!visibleText(markup).includes('Add Teams, Components or Allocation values first'));
});

test('the unavailable Team list names the Refresh button in the same section', async () => {
    const text = visibleText(await render({ availableTeams: [] }));
    assert.ok(text.includes('No Teams available. Load tasks first or use Refresh teams above.'));
});

test('Export JSON and Import JSON are always visible, and Import reveals its text area', async () => {
    const closed = await render();
    const closedText = visibleText(closed);
    assert.ok(closedText.includes('Export JSON'));
    assert.ok(closedText.includes("Downloads this Department's saved settings."));
    assert.ok(closedText.includes('Import JSON'));
    assert.ok(closedText.includes("Replaces only this Department's settings draft; Save to persist."));
    assert.doesNotMatch(closed, /<textarea/);
    assert.ok(!closedText.includes('Apply Import'));
    const open = await render({ showGroupImport: true });
    assert.match(open, /<textarea/);
    assert.ok(visibleText(open).includes('Apply Import'));
});

test('Delete Department states what Save does and the id-keyed review data caveat', async () => {
    const text = visibleText(await render());
    assert.ok(text.includes('Danger zone'));
    assert.ok(text.includes('Delete Department'));
    assert.ok(text.includes("Delete applies when you Save. A Department added later that receives the same internal id reattaches this one's Sprint review data; archiving its review columns avoids that."));
});

test('the editor sections are direct children of the editor in the designed order', async () => {
    const markup = await render();
    const order = ['>Department<', '>Teams 8 of 12<', 'data-first-run-guide-target="components"', '>Data<', '>Danger zone<'];
    const positions = order.map((needle) => markup.indexOf(needle));
    positions.forEach((position, index) => assert.ok(position >= 0, `${order[index]} renders`));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'Department, Teams, Components, Data, Delete in order');
});

// Task 4 sections: Components, Ad Hoc capacity and Excluded capacity.
const COMPONENTS_HELPER = (parent) => `Jira Components that scope this Department's ${parent}: Missing Information, Lead Times, and the Legacy Board (Boards tab).`;
const AD_HOC_HELPER = (parent) => `${parent} whose work is extra or urgent client needs, tracked as its own category inside capacity. Keys from the other era stay listed.`;
const EXCLUDED_HELPER = (parent) => `${parent} whose work is not counted in a Team's capacity: mandatory quarter activities, operations and management. Keys from the other era stay listed.`;

test('Components, Ad Hoc and Excluded name their purpose with the configured parent name', async () => {
    for (const parentPlural of ['Epics', 'Initiatives']) {
        const text = visibleText(await render({ entityNames: { parentPlural } }));
        assert.ok(text.includes(COMPONENTS_HELPER(parentPlural)), `Components helper for ${parentPlural}`);
        assert.ok(text.includes(AD_HOC_HELPER(parentPlural)), `Ad Hoc helper for ${parentPlural}`);
        assert.ok(text.includes(EXCLUDED_HELPER(parentPlural)), `Excluded helper for ${parentPlural}`);
    }
    const markup = await render({ entityNames: { parentPlural: 'Initiatives' } });
    const text = visibleText(markup);
    assert.ok(text.includes('Components'));
    assert.ok(text.includes('Ad Hoc capacity'));
    assert.ok(text.includes('Excluded capacity'));
    assert.ok(!text.includes('Epics for'), 'the old headings are gone');
    assert.ok(!text.includes('Legacy Components for Missing Information and Lead Times'));
    assert.ok(!text.includes('Component is a Jira issue field, usually set on an Epic.'));
    assert.doesNotMatch(markup, /Search epics by key or summary/);
});

test('the three pickers use the shared picker classes inside the editor and none of the old ones', async () => {
    const markup = await render({ entityNames: { parentPlural: 'Initiatives' } });
    assert.doesNotMatch(markup, /component-chip|component-search|component-selector|selected-components-list|component-name/);
    assert.match(markup, /<div class="group-projects-subsection" data-first-run-guide-target="components" tabindex="-1">/);
    assert.equal(count(markup, 'data-first-run-guide-target="components"'), 1);
    assert.ok(count(markup, 'class="selected-team-chip is-wrapping"') >= 4 + 7 + 5, 'Components, Ad Hoc and Excluded chips all wrap');
    assert.match(markup, /placeholder="Search Components to add\.\.\."/);
    assert.equal(count(markup, 'placeholder="Search Initiatives by key or summary..."'), 2);
    assert.doesNotMatch(markup, /placeholder="Search components\.\.\."/);
});

test('every Component, Ad Hoc and Excluded value renders as a chip with a remove button', async () => {
    const { fixture } = await load();
    const markup = await render();
    [...fixture.REFERENCE_COMPONENTS, ...fixture.REFERENCE_AD_HOC_KEYS, ...fixture.REFERENCE_EXCLUDED_KEYS].forEach((value) => {
        assert.ok(markup.includes(`<span class="team-name">${value}</span>`), `${value} chip`);
        assert.ok(markup.includes(`title="Remove ${value}"`), `${value} remove`);
    });
});

test('a 120-character Component keeps its full text in a wrapping chip', async () => {
    const { fixture } = await load();
    const long = 'Payments-'.repeat(14).slice(0, 120);
    const department = fixture.referenceDepartment({ missingInfoComponents: [long] });
    const markup = await render({
        activeGroupDraft: department, filteredGroupDrafts: [department], groupDraft: { groups: [department], defaultGroupId: '' },
    });
    assert.equal(long.length, 120);
    assert.ok(markup.includes(`<span class="team-name">${long}</span>`));
    assert.match(markup, /class="selected-team-chip is-wrapping"><span class="team-name">Payments-/);
});

test('an empty Components list says what Teams-only scoping means for Missing Information, Lead Times and the Board', async () => {
    const { fixture } = await load();
    const department = fixture.referenceDepartment({ missingInfoComponents: [] });
    const base = { activeGroupDraft: department, filteredGroupDrafts: [department], groupDraft: { groups: [department], defaultGroupId: '' } };
    const empty = visibleText(await render(base));
    assert.ok(empty.includes("No Components: Missing Information and Lead Times use Teams only, and the Legacy Board's Component scope is unavailable."));
    assert.ok(!visibleText(await render()).includes('No Components:'), 'saved Components replace the empty text');
});

test('Component search results and the no-results text use the shared result classes', async () => {
    const open = { componentSearchOpen: true, componentSearchQuery: 'pay' };
    const results = await render({ ...open, filteredComponentSearchResults: [{ id: '1', name: 'Payments' }], componentSearchIndex: 0 });
    assert.match(results, /class="team-search-result-item active">Payments</);
    assert.doesNotMatch(results, /component-search-result-item/);
    const none = await render({ ...open, filteredComponentSearchResults: [] });
    assert.match(none, /class="team-search-result-item is-empty">No Components found</);
    assert.match(await render({ ...open, componentSearchLoading: true }), /class="team-search-result-item is-empty">Searching\.\.\.</);
});

test('Ad Hoc and Excluded no-results text names the configured parent', async () => {
    const adHoc = await render({
        entityNames: { parentPlural: 'Initiatives' }, adHocEpicSearchOpen: true, adHocEpicSearchQuery: 'zz', filteredAdHocEpicSearchResults: [],
    });
    assert.match(adHoc, /class="team-search-result-item is-empty">No Initiatives found</);
    const excluded = await render({
        excludedEpicSearchOpen: true, excludedEpicSearchQuery: 'zz', filteredExcludedEpicSearchResults: [],
    });
    assert.match(excluded, /class="team-search-result-item is-empty">No Epics found</);
});

test('the Components, Ad Hoc and Excluded sections are direct children in the designed order', async () => {
    const markup = await render();
    const order = ['>Teams 8 of 12<', '>Components<', '>DELIVERY Allocation<', '>Ad Hoc capacity<', '>Excluded capacity<', '>Data<', '>Danger zone<'];
    const positions = order.map((needle) => markup.indexOf(needle));
    positions.forEach((position, index) => assert.ok(position >= 0, `${order[index]} renders`));
    assert.deepEqual([...positions].sort((a, b) => a - b), positions);
});
