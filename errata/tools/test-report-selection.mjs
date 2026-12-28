/**
 * Checks that report exports contain only checked proposals (no browser).
 *
 *   node errata/tools/test-report-selection.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const errataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const JSZip = require(path.join(errataDir, 'vendor', 'jszip.min.js'));
const Backup = require(path.join(errataDir, 'backup.js'));

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.listeners = {};
    this.classes = new Set();
    this.classList = {
      add: (c) => this.classes.add(c),
      toggle: (c, on) => (on ? this.classes.add(c) : this.classes.delete(c)),
    };
    this.textContent = '';
  }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  set innerHTML(_) { this.children = []; }
  querySelectorAll(sel) {
    const cls = sel.slice(1);
    return this.children.flatMap((c) => [
      ...((c.className || '').split(' ').includes(cls) ? [c] : []),
      ...c.querySelectorAll(sel),
    ]);
  }
  querySelector(sel) {
    if (sel === 'img') return null;
    const [cls, tag] = sel.split(' ');
    const node = this.querySelectorAll(cls)[0];
    return tag ? node.children.find((c) => c.tagName === tag.toUpperCase()) : node;
  }
}

const png = 'data:image/png;base64,AAAA';
const entry = (id, url) => ({
  id, url, title: `title-${id}`, selector: `sel-${id}`,
  oldText: `old-${id}`, newText: `new-${id}`, note: `note-${id}`, screenshot: png,
});
const entries = [
  entry('alpha', 'https://one.example/'),
  entry('bravo', 'https://one.example/'),
  entry('charlie', 'https://two.example/'),
  entry('delta', 'https://three.example/'),
];
const pages = Object.fromEntries(
  entries.map((e) => [e.url, { screenshot: png, title: e.title }])
);

const byId = {};
const downloads = [];
const alerts = [];
let printed = 0;
const confirms = [];
let confirmAnswer = false;
let stored;
const ctx = vm.createContext({
  document: {
    body: new FakeNode('body'),
    getElementById: (id) => (byId[id] ||= new FakeNode('div')),
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => Object.assign(new FakeNode('#text'), { textContent: text }),
    addEventListener() {},
  },
  chrome: {
    storage: {
      local: { get: async () => ({ entries, pages }), set: async (v) => (stored = v) },
      onChanged: { addListener() {} },
    },
    runtime: { getManifest: () => ({ version: '0.0.0' }) },
    downloads: { download: ({ url, filename }) => downloads.push({ blob: url, filename }) },
  },
  window: { print: () => printed++ },
  URL: Object.assign(class extends URL {}, {
    createObjectURL: (blob) => blob,
    revokeObjectURL() {},
  }),
  Blob,
  setTimeout,
  alert: (msg) => alerts.push(msg),
  confirm: (msg) => (confirms.push(msg), confirmAnswer),
  JSZip,
  ErrataBackup: Backup,
  console,
});
vm.runInContext(fs.readFileSync(path.join(errataDir, 'report.js'), 'utf8'), ctx);
await new Promise((r) => setTimeout(r, 0));

const cards = () => byId.list.querySelectorAll('.card');
const box = (id) => cards().find((c) => c.entry.id === id).querySelector('.select-item input');
const toggle = (input, checked) => {
  input.checked = checked;
  input.listeners.change({ target: input });
};

assert.ok(entries.every((e) => box(e.id).checked), 'all proposals start checked');
assert.equal(byId['select-all'].checked, true);
assert.equal(byId.clear.textContent, 'Clear all');

toggle(box('alpha'), false);
toggle(box('charlie'), false);
assert.equal(byId['select-all'].indeterminate, true);
assert.equal(byId.clear.textContent, 'Delete selected');
assert.equal(byId.clear.disabled, false);

// A re-render after a storage change keeps the selection.
vm.runInContext('render()', ctx);
assert.equal(box('alpha').checked, false);
assert.equal(box('bravo').checked, true);

const html = fs.readFileSync(path.join(errataDir, 'report.html'), 'utf8');
assert.match(html, /<button id="export-md">Export Markdown<\/button>/);
assert.equal(/export-md-embed|Markdown \+ images/.test(html), false);

downloads.length = 0;
byId['export-md'].listeners.click();
assert.equal(downloads.length, 1, 'Markdown export is a single file');
assert.match(downloads[0].filename, /report-embedded\.md$/);
const md = await downloads[0].blob.text();
for (const id of ['bravo', 'delta']) assert.ok(md.includes(`old-${id}`));
for (const id of ['alpha', 'charlie']) assert.equal(md.includes(id), false, id);
assert.equal(md.includes('two.example'), false);
assert.match(md, /\*\*Proposals:\*\* 2\n/);
assert.equal(md.split(`src="${png}"`).length - 1, 4, 'two page and two entry screenshots');

downloads.length = 0;
await vm.runInContext('exportBackupZip()', ctx);
const zip = await JSZip.loadAsync(downloads[0].blob);
const backup = JSON.parse(await zip.file('errata-backup.json').async('string'));
assert.deepEqual(backup.entries.map((e) => e.id), ['bravo', 'delta']);
assert.deepEqual(Object.keys(backup.pages), ['https://one.example/', 'https://three.example/']);
assert.deepEqual(Object.keys(backup), ['format', 'version', 'appVersion', 'exportedAt', 'entries', 'pages']);
assert.equal('checked' in backup.entries[0], false);

const groups = byId.list.children;
assert.equal(groups[1].classes.has('unselected'), true, 'empty group hidden in print');
assert.equal(groups[0].querySelector('.print-meta').textContent, 'title-bravo');
const bravo = cards().find((c) => c.entry.id === 'bravo');
assert.equal(bravo.querySelector('.num').dataset.printNum, 1);
assert.equal(cards()[0].classes.has('unselected'), true);

toggle(byId['select-all'], false);
assert.ok(entries.every((e) => !box(e.id).checked));
downloads.length = 0;
await vm.runInContext('exportMarkdown()', ctx);
await vm.runInContext('exportBackupZip()', ctx);
byId.print.listeners.click();
assert.equal(downloads.length, 0);
assert.equal(printed, 0);
assert.equal(alerts.length, 3);
assert.equal(byId.clear.disabled, true);
await byId.clear.listeners.click();
assert.equal(confirms.length, 0);
assert.equal(stored, undefined);

toggle(byId['select-all'], true);
assert.ok(entries.every((e) => box(e.id).checked));
byId.print.listeners.click();
assert.equal(printed, 1);
assert.equal(byId.clear.textContent, 'Clear all');
assert.equal(byId.clear.disabled, false);

toggle(box('alpha'), false);
toggle(box('charlie'), false);
await byId.clear.listeners.click();
assert.equal(confirms.at(-1), 'Delete 2 selected proposals?');
assert.equal(stored, undefined, 'cancelling deletes nothing');

confirmAnswer = true;
await byId.clear.listeners.click();
assert.deepEqual(Array.from(stored.entries, (e) => e.id), ['alpha', 'charlie']);
assert.deepEqual(Object.keys(stored.pages), ['https://one.example/', 'https://two.example/']);
assert.equal(byId.clear.textContent, 'Delete selected');
assert.equal(byId.clear.disabled, true);

toggle(box('charlie'), true);
await byId.clear.listeners.click();
assert.equal(confirms.at(-1), 'Delete 1 selected proposal?');
assert.deepEqual(Array.from(stored.entries, (e) => e.id), ['alpha']);
assert.deepEqual(Object.keys(stored.pages), ['https://one.example/']);

toggle(box('alpha'), true);
assert.equal(byId.clear.textContent, 'Clear all', 'a single checked proposal is Clear all');
await byId.clear.listeners.click();
assert.equal(confirms.at(-1), 'Delete all stored proposals?');
assert.equal(stored.entries.length, 0);
assert.equal(Object.keys(stored.pages).length, 0);

console.log('VERIFY_OK report-selection');
