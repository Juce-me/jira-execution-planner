const test = require('node:test');
const assert = require('node:assert/strict');
const { markupText } = require('./markup_text_helpers.js');

test('markupText keeps only the text around tags and React text separators', () => {
    assert.equal(markupText('<p class="a">2<!-- --> override<!-- -->s <b>now</b></p>'), '2 overrides now');
    assert.equal(markupText('plain'), 'plain');
    assert.equal(markupText('<br/>'), '');
});

test('markupText leaves encoded text encoded and rejects an unclosed tag', () => {
    assert.equal(markupText('<i>a &lt;b&gt; c</i>'), 'a &lt;b&gt; c');
    assert.throws(() => markupText('<i>a</i'), /unclosed tag/);
});
