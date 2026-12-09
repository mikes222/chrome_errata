/**
 * Regression: iframe dialog pick → save → pick same text again must open editor.
 *
 * Uses the shared ErrataCoordination module (same rules as the content script).
 * No browser required.
 *
 * Run from the errata/ folder:
 *   node tools/test-iframe-repick.mjs
 *
 * Or from the repo root:
 *   node errata/tools/test-iframe-repick.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const errataDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

function assertFixtureFiles() {
  const needed = [
    'tools/dialog-iframe-fixture.html',
    'tools/iframe-modal-child.html',
    'picker-coordination.js',
    'picker.js',
    'manifest.json',
  ];
  for (const rel of needed) {
    const p = path.join(errataDir, rel);
    assert.ok(fs.existsSync(p), `missing fixture/source: ${rel}`);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(errataDir, 'manifest.json'), 'utf8'));
  const scripts = manifest.content_scripts?.[0]?.js || [];
  assert.ok(
    scripts.includes('picker-coordination.js') && scripts.includes('picker.js'),
    'manifest must load picker-coordination.js before picker.js'
  );
  assert.equal(scripts.indexOf('picker-coordination.js') < scripts.indexOf('picker.js'), true);
}

function loadCoordination() {
  const mod = require(path.join(errataDir, 'picker-coordination.js'));
  assert.ok(mod && typeof mod.simulateIframeRepickSequence === 'function');
  return mod;
}

function testSimulateRepick(Coord) {
  const result = Coord.simulateIframeRepickSequence();
  assert.equal(result.ok, true, `simulateIframeRepickSequence failed: ${JSON.stringify(result)}`);
  assert.ok(result.openId1 && result.openId2 && result.openId1 !== result.openId2);
}

function testLateClaimIgnored(Coord) {
  const top = Coord.createFrameState({ id: 'top', isTop: true });
  const iframe = Coord.createFrameState({ id: 'iframe', isTop: false });
  top.picking = true;
  iframe.picking = true;

  const entry = {
    oldText: 'fix iframe dialog text',
    url: 'http://x/',
    title: 't',
    selector: 'strong',
    tag: 'strong',
    lang: '',
  };
  const rect = { left: 0, top: 0, width: 1, height: 1, bottom: 1, right: 1 };

  assert.equal(Coord.canHandlePickClick(iframe), true);
  const payload = Coord.buildDelegatePayload(iframe, entry, rect);
  const open = Coord.openRemoteEditor(top, payload);
  assert.equal(open.opened, true);
  Coord.applyClaim(iframe, open.claim);
  assert.equal(iframe.paused, true);

  const closed = Coord.closeEditor(top);
  Coord.applyEditorClosed(iframe, closed.closed);
  assert.equal(iframe.paused, false);

  const late = Coord.applyClaim(iframe, open.claim);
  assert.equal(late.accepted, false, 'late claim must be ignored');
  assert.equal(iframe.paused, false, 'late claim must not re-pause');

  assert.equal(Coord.canHandlePickClick(iframe), true, 'second click must be allowed');
  const payload2 = Coord.buildDelegatePayload(iframe, entry, rect);
  const open2 = Coord.openRemoteEditor(top, payload2);
  assert.equal(open2.opened, true, 'second editor open must succeed');
  assert.equal(top.editorOpen, true);
  assert.equal(top.panelOpen, true);
}

function testDedupeOnlyWhileOpen(Coord) {
  const top = Coord.createFrameState({ id: 'top', isTop: true });
  const entry = { oldText: 'x', url: 'u', title: 't', selector: 'p', tag: 'p', lang: '' };
  const rect = { left: 0, top: 0, width: 1, height: 1, bottom: 1, right: 1 };
  const payload = { openId: 'abc', epoch: 1, entry, rect };
  assert.equal(Coord.openRemoteEditor(top, payload).opened, true);
  assert.equal(Coord.openRemoteEditor(top, payload).opened, false, 'in-flight dedupe');
  Coord.closeEditor(top);
  payload.openId = 'abc-2';
  payload.epoch = 2;
  assert.equal(Coord.openRemoteEditor(top, payload).opened, true);
}

function testStalePauseSelfHeal(Coord) {
  const iframe = Coord.createFrameState({ id: 'iframe', isTop: false });
  iframe.picking = true;
  iframe.paused = true;
  assert.equal(Coord.canHandlePickClick(iframe), true);
  assert.equal(iframe.paused, false);
}

assertFixtureFiles();
const Coord = loadCoordination();
testSimulateRepick(Coord);
testLateClaimIgnored(Coord);
testDedupeOnlyWhileOpen(Coord);
testStalePauseSelfHeal(Coord);

console.log('VERIFY_OK iframe-repick regression');
console.log(
  JSON.stringify(
    {
      fixture: 'tools/dialog-iframe-fixture.html + iframe-modal-child.html',
      scenario: 'pick → save → late claim → pick same text → editor opens',
      run: 'node tools/test-iframe-repick.mjs',
    },
    null,
    2
  )
);
