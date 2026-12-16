const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const esbuild = require('esbuild');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const code = esbuild.buildSync({ entryPoints: [path.join(__dirname, '../frontend/src/settings/AllocationTypeSelector.jsx')], bundle: true, write: false, format: 'cjs', platform: 'node', external: ['react'] }).outputFiles[0].text;
const mod = { exports: {} };
new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
const { default: Selector, savedAllocationSource } = mod.exports;
const saved = { configurations: [
    { model: 'legacy', fields: {} },
    { model: 'rnd_2027', fields: { allocation: { fieldId: 'customfield_10099' } }, scope: { projects: [{ key: 'SYN' }] }, hierarchy: { parentIssueTypeId: '10003', planningIssueTypeId: '10002' }, allocationTypes: [{ value: 'Dormant', type: 'product' }] },
] };

test('Department picker catalog source uses saved DELIVERY Initiative metadata', () => {
    assert.deepEqual(savedAllocationSource(saved), { fieldId: 'customfield_10099', projectKey: 'SYN', issueTypeId: '10003' });
    assert.equal(savedAllocationSource(null), null);
    assert.equal(savedAllocationSource({ configurations: [{ model: 'rnd_2027', fields: {} }] }), null);
});

const element = (props) => React.createElement(Selector, { backendUrl: 'http://example.test', setGroupDraft() {}, promoted: true, ...props });
const ADMIN_SENTENCE = 'Ask an administrator to save the DELIVERY Allocation field in Project config → Field mapping to list its values.';
const SOURCE_SENTENCE = 'Initiative Allocation values defining this Department&#x27;s DELIVERY Board, each Product or Tech; unmapped is No Allocation.';

test('Department picker renders only its Department classification', () => {
    const group = { id: 'g1', allocationTypes: [{ value: 'Growth', type: 'tech' }] };
    const markup = renderToStaticMarkup(element({ group, savedWorkConfigurations: saved }));
    assert.match(markup, /DELIVERY Allocation/);
    assert.match(markup, /Remove tech value Growth/);
    assert.doesNotMatch(markup, /Dormant/);
    assert.ok(!markup.includes(SOURCE_SENTENCE));
    assert.match(markup, /data-settings-help="deptAllocation"/);
    assert.match(markup, /Move Growth to Product/);
});

test('with a saved source the search input is always visible, with no reveal button and no autoFocus', () => {
    const markup = renderToStaticMarkup(element({ group: { id: 'g1', allocationTypes: [] }, savedWorkConfigurations: saved }));
    assert.match(markup, /<input[^>]*placeholder="Type to search Allocation values"/);
    assert.match(markup, /<input[^>]*aria-label="Search Allocation values"/);
    assert.doesNotMatch(markup, /Add Allocation value/);
    assert.doesNotMatch(markup, /autofocus/i);
    assert.doesNotMatch(markup, /<input[^>]*disabled/);
    assert.ok(!markup.includes('Ask an administrator'));
    assert.match(markup, /No Product values: none of this Department(?:'|&#x27;)s values count as Product\./);
    assert.match(markup, /No Tech values\./);
});

test('Product and Tech lists sit side by side in the shared two-column grid with wrapping chips', () => {
    const group = { id: 'g1', allocationTypes: [{ value: 'Growth', type: 'tech' }, { value: 'Renewal', type: 'product' }] };
    const markup = renderToStaticMarkup(element({ group, savedWorkConfigurations: saved }));
    const grid = markup.indexOf('class="settings-two-col-grid"');
    assert.ok(grid >= 0, 'grid renders');
    const product = markup.indexOf('data-allocation-type="product"');
    const tech = markup.indexOf('data-allocation-type="tech"');
    assert.ok(grid < product && product < tech, 'both lists render inside the grid, Product first');
    assert.match(markup, /class="selected-team-chip is-wrapping product-chip"/);
    assert.match(markup, /class="selected-team-chip is-wrapping tech-chip"/);
});

test('promoted without a saved field shows the administrator sentence, no input, and saved values stay removable', () => {
    const group = { id: 'g1', allocationTypes: [{ value: 'Growth', type: 'tech' }] };
    const missing = renderToStaticMarkup(element({ group, savedWorkConfigurations: null }));
    assert.ok(missing.includes(ADMIN_SENTENCE));
    assert.doesNotMatch(missing, /<input/);
    assert.doesNotMatch(missing, /Add Allocation value/);
    assert.match(missing, /Remove tech value Growth/);
});

test('while the saved bundle is loading the section and values render and only the administrator sentence is held back', () => {
    const group = { id: 'g1', allocationTypes: [{ value: 'Growth', type: 'tech' }] };
    const loading = renderToStaticMarkup(element({ group, savedWorkConfigurations: null, bundleLoading: true }));
    assert.match(loading, /DELIVERY Allocation/);
    assert.match(loading, /Remove tech value Growth/);
    assert.ok(!loading.includes('Ask an administrator'));
    assert.doesNotMatch(loading, /<input/);
});

test('exactly 200 values replace the input with the cap sentence and hide no chip', () => {
    const allocationTypes = Array.from({ length: 200 }, (_, index) => ({ value: `Value ${index}`, type: index % 2 ? 'tech' : 'product' }));
    const markup = renderToStaticMarkup(element({ group: { id: 'g1', allocationTypes }, savedWorkConfigurations: saved }));
    assert.ok(markup.includes('200 of 200 values selected.'));
    assert.doesNotMatch(markup, /<input/);
    assert.equal((markup.match(/class="selected-team-chip /g) || []).length, 200);
    const under = renderToStaticMarkup(element({ group: { id: 'g1', allocationTypes: allocationTypes.slice(0, 199) }, savedWorkConfigurations: saved }));
    assert.match(under, /<input/);
    assert.ok(!under.includes('200 of 200'));
});
