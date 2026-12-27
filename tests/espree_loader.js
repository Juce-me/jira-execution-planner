const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const { repoRoot } = require('./frontend_source_helpers');

// Same pin as scripts/extraction_lint/run.sh. espree is deliberately not a repo dependency: it is installed
// into gitignored tmp/ on first use. It has its own folder because run.sh rewrites tmp/lint in place.
const ESPREE_VERSION = '10.4.0';

// `node --test` runs files in parallel, so several processes can get here at once. Each builds in a private
// folder and publishes it with one rename: `target` is either absent or complete, and the first rename wins.
function publishOnce(target, build) {
    if (fs.existsSync(target)) return;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const staging = fs.mkdtempSync(`${target}.partial-`);
    try {
        build(staging);
        try { fs.renameSync(staging, target); } catch (error) { if (!fs.existsSync(target)) throw error; }
    } finally {
        fs.rmSync(staging, { recursive: true, force: true });
    }
}

function loadEspree() {
    const target = path.join(repoRoot, 'tmp', `espree-${ESPREE_VERSION}`);
    publishOnce(target, (staging) => {
        execFileSync('npm', ['install', '--prefix', staging, '--no-audit', '--no-fund', `espree@${ESPREE_VERSION}`], { stdio: 'inherit' });
    });
    return require(path.join(target, 'node_modules', 'espree'));
}

module.exports = { ESPREE_VERSION, loadEspree, publishOnce };
