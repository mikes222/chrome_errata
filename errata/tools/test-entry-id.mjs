/**
 * Checks stable correction entry ids and duplicate saves (no browser).
 *
 *   node errata/tools/test-entry-id.mjs
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const errataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { ID_FIELDS, canonicalEntryString, computeEntryId } = require(
  path.join(errataDir, 'entry-id.js')
);
const Backup = require(path.join(errataDir, 'backup.js'));

const base = {
  url: 'https://example.com/',
  selector: 'p',
  tag: 'p',
  oldText: 'teh quick',
  lang: 'en',
};

assert.deepEqual(ID_FIELDS, ['url', 'topUrl', 'selector', 'tag', 'oldText', 'lang']);
const canonical =
  '[["url","https://example.com/"],["topUrl","https://example.com/"],' +
  '["selector","p"],["tag","p"],["oldText","teh quick"],["lang","en"]]';
assert.equal(canonicalEntryString(base), canonical);

const id = await computeEntryId(base);
assert.match(id, /^[0-9a-f]{64}$/);
assert.equal(id, createHash('sha256').update(canonical, 'utf8').digest('hex'));
assert.equal(await computeEntryId({ ...base }), id);

// Reviewer-specific fields and surrounding whitespace do not matter.
assert.equal(
  await computeEntryId({
    ...base,
    oldText: '  teh quick\n',
    title: 'Other title',
    newText: 'the quick',
    note: 'typo',
    createdAt: '2030-01-01T00:00:00.000Z',
    screenshot: 'data:image/png;base64,aaa',
  }),
  id
);
assert.equal(
  await computeEntryId({ ...base, oldText: 'caf\u00e9' }),
  await computeEntryId({ ...base, oldText: 'cafe\u0301' })
);

for (const field of ID_FIELDS) {
  assert.notEqual(await computeEntryId({ ...base, [field]: 'changed' }), id, field);
}

// Service worker save path with an in-memory storage stub.
const store = { entries: [{ ...base, id: 'legacy123' }], pages: {} };
let listener;
const ctx = vm.createContext({
  crypto: globalThis.crypto,
  TextEncoder,
  console,
  chrome: {
    storage: {
      local: {
        get: async (defaults) => structuredClone({ ...defaults, ...store }),
        set: async (values) => Object.assign(store, structuredClone(values)),
      },
    },
    runtime: { onMessage: { addListener: (fn) => (listener = fn) } },
  },
});
ctx.importScripts = (file) =>
  vm.runInContext(fs.readFileSync(path.join(errataDir, file), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(errataDir, 'service-worker.js'), 'utf8'), ctx);
const send = (msg) => new Promise((resolve) => listener(msg, {}, resolve));

assert.equal((await send({ type: 'tc-entry-id', entry: base })).duplicate, false);
const [first, second] = await Promise.all([
  send({ type: 'tc-save', entry: { ...base, newText: 'first' }, pageScreenshot: 'one' }),
  send({ type: 'tc-save', entry: { ...base, newText: 'second' }, pageScreenshot: 'two' }),
]);
assert.equal(first.ok, true);
assert.equal(first.id, id);
assert.equal(second.duplicate, true);
assert.equal(store.entries.length, 2);
assert.equal(store.entries[0].id, 'legacy123');
assert.equal(store.entries[1].id, id);
assert.equal(store.entries[1].newText, 'first');
assert.equal(store.pages[base.url].screenshot, 'one');
assert.equal((await send({ type: 'tc-entry-id', entry: base })).duplicate, true);

// Import keeps old ids as they are and dedupes matching checksums.
const merged = Backup.mergeBackup(
  { entries: store.entries, pages: {} },
  { entries: [{ ...base, id: 'old-zip-id' }, { ...base, id }], pages: {} }
);
assert.equal(merged.added, 1);
assert.equal(merged.skipped, 1);
assert.equal(merged.entries.at(-1).id, 'old-zip-id');

const picker = fs.readFileSync(path.join(errataDir, 'picker.js'), 'utf8');
assert.match(picker, /type: 'tc-entry-id'/);
assert.match(picker, /topUrl: location\.href/);
assert.equal(/id: Date\.now\(\)/.test(picker), false);

console.log('VERIFY_OK entry-id');
