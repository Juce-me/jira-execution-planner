const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

// Markup probes for the Ad Hoc and Excluded key pickers (plan EXEC-department-editor-layout-copy-clarity, Task 4):
// GroupEpicSelector renders on the shared Department editor picker classes.
const code = esbuild.buildSync({
    entryPoints: [path.join(__dirname, '../frontend/src/settings/GroupEpicSelector.jsx')],
    bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react'], loader: { '.jsx': 'jsx' },
}).outputFiles[0].text;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const Selector = mod.exports.default;

const noop = () => {};
const render = (props = {}) => renderToStaticMarkup(React.createElement(Selector, {
    label: 'Ad Hoc capacity', selectedEpics: [], onSearchChange: noop, onAddEpic: noop, onRemoveEpic: noop, ...props,
}));
const count = (haystack, needle) => haystack.split(needle).length - 1;

test('renders on the shared section, heading, helper, chip and search classes only', () => {
    const markup = render({
        helper: 'Initiatives whose work is extra.', placeholder: 'Search Initiatives by key or summary...',
        selectedEpics: ['DEMO-1', 'DEMO-2'],
    });
    assert.match(markup, /^<div class="group-projects-subsection">/);
    assert.match(markup, /<div class="team-selector-label">Ad Hoc capacity<\/div>/);
    assert.match(markup, /<div class="group-field-helper">Initiatives whose work is extra\.<\/div>/);
    assert.match(markup, /<div class="selected-teams-list">/);
    assert.equal(count(markup, 'class="selected-team-chip is-wrapping"'), 2);
    assert.equal(count(markup, 'class="remove-btn"'), 2);
    assert.match(markup, /<div class="team-search-wrapper"><input[^>]*class="team-search-input"[^>]*placeholder="Search Initiatives by key or summary\.\.\."/);
    assert.doesNotMatch(markup, /component-chip|component-search|component-selector|component-name|selected-components-list/);
});

test('an empty list shows the helper and the empty text, and the input stays visible', () => {
    const markup = render({ helper: 'What this list is for.', emptyText: 'Nothing listed yet.' });
    assert.match(markup, /<div class="group-field-helper">What this list is for\.<\/div>/);
    assert.match(markup, /<div class="team-selector-empty">Nothing listed yet\.<\/div>/);
    assert.doesNotMatch(markup, /selected-teams-list/);
    assert.match(markup, /class="team-search-input"/);
});

test('the empty text gives way to the chips, and helper and empty text are optional', () => {
    const withChips = render({ emptyText: 'Nothing listed yet.', selectedEpics: ['DEMO-1'] });
    assert.doesNotMatch(withChips, /Nothing listed yet/);
    const bare = render();
    assert.doesNotMatch(bare, /group-field-helper|team-selector-empty/);
});

test('every selected key renders as a chip with a labelled remove button', () => {
    const keys = ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7'];
    const markup = render({ selectedEpics: keys });
    keys.forEach((key) => {
        assert.match(markup, new RegExp(`<span class="team-name">${key}</span>`));
        assert.ok(markup.includes(`title="Remove ${key}"`));
    });
});

test('open results use the shared result classes, with the noun-specific no-results text', () => {
    const open = { searchOpen: true, searchQuery: 'ab' };
    const results = render({ ...open, searchResults: [{ key: 'DEMO-9', summary: 'Nine' }], searchIndex: 0 });
    assert.match(results, /<div class="team-search-results">/);
    assert.match(results, /class="team-search-result-item active"/);
    assert.ok(results.includes('DEMO-9') && results.includes('Nine'));
    const none = render({ ...open, searchResults: [], noResultsText: 'No Initiatives found' });
    assert.match(none, /class="team-search-result-item is-empty">No Initiatives found</);
    const searching = render({ ...open, searchLoading: true });
    assert.match(searching, /class="team-search-result-item is-empty">Searching\.\.\.</);
    assert.doesNotMatch(render(), /team-search-results/);
});
