/**
 * Checks that report page URLs are new-tab anchors (no browser).
 *
 *   node errata/tools/test-report-links.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const errataDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

class FakeNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.style = {};
    this.classList = { add() {}, toggle() {} };
    this.dataset = {};
    this.textContent = '';
  }
  querySelectorAll(sel) {
    const cls = sel.slice(1);
    return this.children.flatMap((c) => [
      ...(c.className === cls ? [c] : []),
      ...c.querySelectorAll(sel),
    ]);
  }
  appendChild(child) { this.children.push(child); return child; }
  append(...nodes) { this.children.push(...nodes); }
  addEventListener() {}
  querySelector(sel) {
    if (sel === 'img') return null;
    const [cls, tag] = sel.slice(1).split(' ');
    const node = this.find((n) => (n.className || '').split(' ').includes(cls));
    return tag ? node.find((n) => n.tagName === tag.toUpperCase()) : node;
  }
  set innerHTML(_) { this.children = []; }
  find(pred) {
    if (pred(this)) return this;
    for (const c of this.children) {
      const hit = c.find(pred);
      if (hit) return hit;
    }
    return null;
  }
}

const url = 'https://example.com/a_b?x=1&y=2';
const entries = [
  { id: '1', url, title: 'A <b> | c', oldText: 'o', newText: 'n' },
  { id: '2', url: 'about:srcdoc', title: 'Blank', oldText: 'o', newText: 'n' },
];
const byId = {};
const document = {
  body: new FakeNode('body'),
  getElementById: (id) => (byId[id] ||= new FakeNode('div')),
  createElement: (tag) => new FakeNode(tag),
  createTextNode: (text) => Object.assign(new FakeNode('#text'), { textContent: text }),
  addEventListener() {},
};
const chrome = {
  storage: {
    local: { get: async () => ({ entries, pages: {} }), set: async () => {} },
    onChanged: { addListener() {} },
  },
};
const ctx = vm.createContext({ document, chrome, window: {}, URL, console });
vm.runInContext(fs.readFileSync(path.join(errataDir, 'report.js'), 'utf8'), ctx);
await new Promise((r) => setTimeout(r, 0));

const [linked, plain] = byId.list.children;
const a = linked.find((n) => n.tagName === 'A');
assert.ok(a, 'page URL heading must contain an anchor');
assert.equal(a.href, url);
assert.equal(a.target, '_blank');
assert.equal(a.rel, 'noopener noreferrer');
assert.equal(a.textContent, url);
assert.equal(plain.find((n) => n.tagName === 'A'), null, 'about: URLs stay plain text');

for (const embed of [false, true]) {
  const md = vm.runInContext(
    `(() => { const g = groupByUrl(); return buildMarkdown(g, numbering(g), ${embed}); })()`,
    ctx
  );
  const anchors = md.match(/<a [^>]*>/g) || [];
  assert.equal(anchors.length, 2, 'overview and section URL are anchors');
  for (const tag of anchors) {
    assert.equal(
      tag,
      '<a href="https://example.com/a_b?x=1&amp;y=2" target="_blank" rel="noopener noreferrer">'
    );
  }
  assert.match(md, /A &lt;b&gt; &#124; c<\/a>/);
  assert.equal(/\]\(https:/.test(md), false);
}

console.log('VERIFY_OK report-links');
