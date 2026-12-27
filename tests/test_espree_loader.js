const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { ESPREE_VERSION, publishOnce } = require('./espree_loader');
const { repoRoot } = require('./frontend_source_helpers');

function scratchTarget(t) {
    fs.mkdirSync(path.join(repoRoot, 'tmp'), { recursive: true });
    const dir = fs.mkdtempSync(path.join(repoRoot, 'tmp', 'espree-loader-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return { dir, target: path.join(dir, 'package') };
}

test('an install stays invisible until it is complete, and the first of two racing installs is kept', (t) => {
    const { dir, target } = scratchTarget(t);
    publishOnce(target, (slow) => {
        fs.writeFileSync(path.join(slow, 'owner'), 'slow');
        assert.equal(fs.existsSync(target), false, 'a half-written install must not be visible');
        publishOnce(target, (fast) => fs.writeFileSync(path.join(fast, 'owner'), 'fast'));
    });
    assert.equal(fs.readFileSync(path.join(target, 'owner'), 'utf8'), 'fast');
    assert.deepEqual(fs.readdirSync(dir), ['package'], 'the losing install must be removed');
    publishOnce(target, () => assert.fail('a published install must be reused'));
});

test('a failed install publishes nothing, so the next run retries', (t) => {
    const { dir, target } = scratchTarget(t);
    assert.throws(() => publishOnce(target, () => { throw new Error('install failed'); }), /install failed/);
    assert.deepEqual(fs.readdirSync(dir), []);
});

test('the tests and the extraction lint pin the same espree', () => {
    const runner = fs.readFileSync(path.join(repoRoot, 'scripts', 'extraction_lint', 'run.sh'), 'utf8');
    assert.ok(runner.includes(`espree: '${ESPREE_VERSION}'`));
    assert.ok(runner.includes(`espree@${ESPREE_VERSION}`));
});
