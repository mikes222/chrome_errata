/**
 * Round-trip test for Errata backup zip format (no browser).
 *
 * Windows (repo root):
 *   node errata\tools\test-backup-roundtrip.mjs
 *
 * From errata/:
 *   node tools\test-backup-roundtrip.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const errataDir = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);

function load() {
  const jszipPath = path.join(errataDir, 'vendor', 'jszip.min.js');
  const backupPath = path.join(errataDir, 'backup.js');
  assert.ok(fs.existsSync(jszipPath), 'vendor/jszip.min.js missing');
  assert.ok(fs.existsSync(backupPath), 'backup.js missing');
  const JSZip = require(jszipPath);
  const Backup = require(backupPath);
  assert.ok(JSZip);
  assert.ok(Backup && Backup.zipBackup && Backup.unzipBackup);
  return { JSZip, Backup };
}

function sampleData() {
  return {
    entries: [
      {
        id: 'abc1',
        url: 'https://example.com/page',
        title: 'Example',
        lang: 'en',
        selector: 'p > em',
        tag: 'em',
        oldText: 'teh quick',
        newText: 'the quick',
        note: 'typo',
        createdAt: '2026-01-01T00:00:00.000Z',
        screenshot: 'data:image/png;base64,aaa',
      },
    ],
    pages: {
      'https://example.com/page': {
        screenshot: 'data:image/png;base64,bbb',
        capturedAt: '2026-01-01T00:00:00.000Z',
        title: 'Example',
      },
    },
  };
}

async function testZipRoundTrip({ JSZip, Backup }) {
  const sample = sampleData();
  const buf = await Backup.zipBackup(JSZip, sample.entries, sample.pages, {
    type: 'nodebuffer',
  });
  assert.ok(buf && buf.length > 20, 'zip buffer expected');
  const restored = await Backup.unzipBackup(JSZip, buf);
  assert.equal(restored.entries.length, 1);
  assert.equal(restored.entries[0].oldText, 'teh quick');
  assert.equal(restored.entries[0].newText, 'the quick');
  assert.equal(restored.entries[0].screenshot, 'data:image/png;base64,aaa');
  assert.equal(
    restored.pages['https://example.com/page'].screenshot,
    'data:image/png;base64,bbb'
  );
}

function testParseRejectsGarbage({ Backup }) {
  assert.throws(() => Backup.parseBackupObject({}), /format/);
  assert.throws(() => Backup.parseBackupObject({ format: 'errata-backup', version: 99, entries: [] }), /version/);
  assert.throws(
    () => Backup.parseBackupObject({ format: 'errata-backup', version: 1, entries: null }),
    /entries/
  );
}

function testGzPayloadShape({ Backup }) {
  // Import path accepts gzip of the same JSON; verify payload is gzippable.
  const payload = Backup.buildBackupPayload(sampleData().entries, sampleData().pages);
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(payload), 'utf8'));
  assert.equal(gz[0], 0x1f);
  assert.equal(gz[1], 0x8b);
  const text = zlib.gunzipSync(gz).toString('utf8');
  const restored = Backup.parseBackupObject(JSON.parse(text));
  assert.equal(restored.entries[0].id, 'abc1');
}

function testMergeAddsWithoutWipe({ Backup }) {
  const existing = {
    entries: [
      {
        id: 'keep-me',
        oldText: 'local',
        newText: 'local-new',
        url: 'https://a.example/',
      },
      {
        id: 'conflict',
        oldText: 'existing-wins',
        newText: 'keep',
        url: 'https://a.example/',
      },
    ],
    pages: {
      'https://a.example/': { screenshot: 'data:image/png;base64,LOCAL', title: 'A' },
    },
  };
  const incoming = {
    entries: [
      {
        id: 'conflict',
        oldText: 'imported-loses',
        newText: 'nope',
        url: 'https://a.example/',
      },
      {
        id: 'new-one',
        oldText: 'fresh',
        newText: 'fresh-new',
        url: 'https://b.example/',
      },
    ],
    pages: {
      'https://a.example/': { screenshot: 'data:image/png;base64,IMPORT', title: 'ImportA' },
      'https://b.example/': { screenshot: 'data:image/png;base64,B', title: 'B' },
    },
  };

  const merged = Backup.mergeBackup(existing, incoming);
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 1);
  assert.equal(merged.entries.length, 3);
  assert.equal(
    merged.entries.find((e) => e.id === 'conflict').oldText,
    'existing-wins',
    'existing entry wins on id conflict'
  );
  assert.ok(merged.entries.some((e) => e.id === 'keep-me'));
  assert.ok(merged.entries.some((e) => e.id === 'new-one'));
  assert.equal(
    merged.pages['https://a.example/'].screenshot,
    'data:image/png;base64,LOCAL',
    'existing page screenshot kept'
  );
  assert.equal(merged.pages['https://b.example/'].title, 'B');
  assert.equal(merged.pagesAdded, 1);
}

function testUiWiring() {
  const html = fs.readFileSync(path.join(errataDir, 'report.html'), 'utf8');
  assert.match(html, /id="export-zip"/);
  assert.match(html, /id="import-zip"/);
  assert.match(html, /vendor\/jszip\.min\.js/);
  assert.match(html, /backup\.js/);
  assert.equal(/export-json/.test(html), false, 'Export JSON button must be removed');

  const report = fs.readFileSync(path.join(errataDir, 'report.js'), 'utf8');
  assert.equal(/function exportJson/.test(report), false);
  assert.equal(/export-json/.test(report), false);
  assert.match(report, /exportBackupZip/);
  assert.match(report, /importBackupFromFile/);
  assert.match(report, /mergeBackup/);
  assert.equal(
    /replaces all proposals/.test(report),
    false,
    'import must not wipe/replace existing proposals'
  );
}

const libs = load();
await testZipRoundTrip(libs);
testParseRejectsGarbage(libs);
testGzPayloadShape(libs);
testMergeAddsWithoutWipe(libs);
testUiWiring();

console.log('VERIFY_OK backup-roundtrip');
console.log(
  JSON.stringify(
    {
      format: 'errata-backup.zip containing errata-backup.json',
      alsoImport: '.gz of the same JSON',
      run: 'node errata/tools/test-backup-roundtrip.mjs',
    },
    null,
    2
  )
);
