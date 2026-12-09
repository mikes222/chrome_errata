/**
 * Regression: iframe dialog pick → save → pick same text again must open editor.
 *
 * Uses the shared ErrataCoordination module (same rules as the content script)
 * plus live-path source checks that would fail on the real Chrome bugs:
 *   - post-save tc-start-pick / armPickListeners re-arm
 *   - debug attrs poisoning isOwnUi via closest('[data-tc-editor]')
 *
 * No browser required for this file.
 *
 * ---------------------------------------------------------------------------
 * HOW TO RUN (Windows)
 * ---------------------------------------------------------------------------
 *
 * From repo root (chrome_errata):
 *
 *   node errata\tools\test-iframe-repick.mjs
 *
 * From the errata folder:
 *
 *   cd errata
 *   node tools\test-iframe-repick.mjs
 *
 * Success prints: VERIFY_OK iframe-repick regression
 *
 * Optional live Chrome e2e (Selenium BiDi, loads unpacked extension):
 *
 *   pip install "selenium>=4.34"
 *   python errata\tools\e2e_iframe_repick.py
 *
 *   (or: cd errata && python tools\e2e_iframe_repick.py)
 *
 * macOS/Linux: use forward slashes (errata/tools/...).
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

function testLivePickerHasPostSaveRearm() {
  const src = fs.readFileSync(path.join(errataDir, 'picker.js'), 'utf8');
  assert.match(
    src,
    /postToSameOriginFrames\('tc-start-pick'\)/,
    'picker.js must re-nudge nested frames after delegated save'
  );
  assert.match(src, /function armPickListeners/, 'picker.js must re-arm pick listeners');
  assert.match(src, /errata-e2e/, 'picker.js must expose e2e bridge');
  assert.match(src, /ensureEditorUI/, 'editor UI must be top-frame-only via ensureEditorUI');
}

/**
 * Regression that fails on the live Chrome bug: publishing data-tc-editor onto
 * <html> made isOwnUi() treat every page node as Errata chrome (closest match),
 * so clicks after start/save never opened the editor again.
 */
function testDebugAttrsMustNotPoisonOwnUi() {
  const src = fs.readFileSync(path.join(errataDir, 'picker.js'), 'utf8');

  assert.match(src, /data-tc-dbg-editor/, 'debug state must use data-tc-dbg-* prefix');
  assert.match(src, /data-tc-dbg-picking/);
  assert.match(src, /data-tc-dbg-paused/);

  // Must not write the editor marker onto documentElement (poison for closest).
  assert.equal(
    /documentElement[\s\S]{0,400}setAttribute\(\s*['"]data-tc-editor['"]/.test(src),
    false,
    'must not set data-tc-editor on documentElement'
  );

  // isOwnUi closest list must not include bare [data-tc-editor] (matches value "0" too).
  const ownUiClosest = src.match(/el\.closest\(\s*(['"`])([^'"`]+)\1\s*\)/g) || [];
  const poisoned = ownUiClosest.some((call) => /\[data-tc-editor\]/.test(call));
  assert.equal(
    poisoned,
    false,
    'isOwnUi must not use closest(...[data-tc-editor]...) — use #tc-editor / host only'
  );

  // Simulate the DOM trap that broke live picks.
  function poisonedOwnUi(el, htmlHasEditorAttr) {
    const closest = (sel) => {
      if (!htmlHasEditorAttr) return null;
      if (sel.includes('[data-tc-editor]')) return { tag: 'HTML' };
      return null;
    };
    return !!(el && closest('#tc-root, #tc-editor, [data-tc-editor], [data-tc-editor-host]'));
  }
  function fixedOwnUi(el, htmlHasDbgAttr) {
    const closest = (sel) => {
      // dbg attrs on html must not match
      if (htmlHasDbgAttr && sel.includes('data-tc-dbg')) return { tag: 'HTML' };
      if (sel.includes('[data-tc-editor]') && !sel.includes('#')) return { tag: 'HTML' };
      return null;
    };
    return !!(el && closest('#tc-root, #tc-editor, [data-tc-editor-host]'));
  }

  const pageStrong = { tag: 'STRONG' };
  assert.equal(
    poisonedOwnUi(pageStrong, true),
    true,
    'precondition: old selector would mark page text as own UI'
  );
  assert.equal(
    fixedOwnUi(pageStrong, true),
    false,
    'fixed selector must allow page text even when dbg attrs exist on <html>'
  );
}

/**
 * Plain-page bug: closeEditor set panel.style.display='none' when panel.open was
 * already false (saveEntry closed it first). Next showModal() left .open true but
 * the dialog stayed invisible until refresh.
 */
function testCloseMustNotLeaveDisplayNone() {
  const src = fs.readFileSync(path.join(errataDir, 'picker.js'), 'utf8');
  // closeEditor must clear display, not assign 'none'.
  assert.match(
    src,
    /panel\.style\.display\s*=\s*['"]['"]/,
    'close/show path must clear inline display before/after dialog lifecycle'
  );
  const closeFn = src.match(/function closeEditor[\s\S]*?\n  async function cropScreenshot/);
  assert.ok(closeFn, 'closeEditor function block found');
  assert.equal(
    /style\.display\s*=\s*['"]none['"]/.test(closeFn[0]),
    false,
    'closeEditor must not set display:none on #tc-editor (breaks next showModal)'
  );
  assert.match(
    src,
    /showModal can wedge|display:none keeps the dialog invisible|Never leave inline display:none/,
    'showEditorDialog/closeEditor must document the display:none footgun'
  );
}

assertFixtureFiles();
const Coord = loadCoordination();
testSimulateRepick(Coord);
testLateClaimIgnored(Coord);
testDedupeOnlyWhileOpen(Coord);
testStalePauseSelfHeal(Coord);
testLivePickerHasPostSaveRearm();
testDebugAttrsMustNotPoisonOwnUi();
testCloseMustNotLeaveDisplayNone();

console.log('VERIFY_OK iframe-repick regression');
console.log(
  JSON.stringify(
    {
      fixture: 'tools/dialog-iframe-fixture.html + iframe-modal-child.html',
      scenario: 'pick → save → late claim → pick same text → editor opens',
      liveBugs: [
        'debug data-tc-editor on <html> must not poison isOwnUi',
        'closeEditor must not leave display:none on #tc-editor',
      ],
      run: 'node errata/tools/test-iframe-repick.mjs',
      e2e: 'python errata/tools/e2e_iframe_repick.py',
    },
    null,
    2
  )
);
