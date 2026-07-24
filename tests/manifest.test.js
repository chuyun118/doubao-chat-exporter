const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageLock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const popupHtml = fs.readFileSync(path.join(root, 'popup.html'), 'utf8');

test('manifest loads chat support scripts before the content orchestrator', () => {
  const scripts = manifest.content_scripts[0].js;
  assert.deepEqual(scripts, [
    'export-v2-model.js',
    'export-v2-journal-client.js',
    'readable-journal-core.js',
    'segment-turn-core.js',
    'segment-boundary-core.js',
    'segment-capture-policy.js',
    'structured-calibrator.js',
    'reconciliation-core-v2.js',
    'export-v2-validator.js',
    'capture-state-machine.js',
    'chat-export-core.js',
    'virtual-list-probe.js',
    'coordinate-rebase-recovery-model.js',
    'coordinate-rebase-recovery-probe.js',
    'doubao-adapter.js',
    'capture-trace-core.js',
    'checkpoint-seek-model.js',
    'content-v2.js'
  ]);
  assert.deepEqual(manifest.content_scripts[0].matches, ['https://www.doubao.com/*']);
  scripts.forEach(file => assert.equal(fs.existsSync(path.join(root, file)), true, file));
});

test('manifest identifies the segmented long-chat release', () => {
  assert.equal(manifest.version, '2.1.0');
  assert.equal(packageJson.version, manifest.version);
  assert.equal(packageLock.version, manifest.version);
  assert.equal(packageLock.packages[''].version, manifest.version);
});

test('popup loads the export bootstrap before its event handlers', () => {
  const bootstrapIndex = popupHtml.indexOf('src="export-bootstrap.js"');
  const popupIndex = popupHtml.indexOf('src="popup.js"');
  assert.notEqual(bootstrapIndex, -1);
  assert.equal(bootstrapIndex < popupIndex, true);
  assert.equal(popupHtml.includes('src="export-v2-journal-client.js"'), true);
  assert.equal(popupHtml.includes('id="baselineUserCount"'), true);
});
