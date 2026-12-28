const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const lightboxEl = document.getElementById('lightbox');
const lightboxImg = lightboxEl && lightboxEl.querySelector('img');
let entries = [];
let pages = {};
// Export selection for this open report; anything not listed here is checked.
const unchecked = new Set();
const selectionKey = (e) => (e.id != null ? String(e.id) : e);
const isSelected = (e) => !unchecked.has(selectionKey(e));
const selectedEntries = () => entries.filter(isSelected);

// Screenshots in storage are full PNG data URLs (not separate thumbs).
 // Entry shots are cropped around the element (+ ~160px pad) at capture DPR;
 // page shots are the full visible viewport from captureVisibleTab.
 // The report CSS only scales them down for layout — click opens stored pixels.

function openLightbox(src) {
  if (!lightboxEl || !lightboxImg || !src) return;
  lightboxImg.src = src;
  lightboxEl.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  if (!lightboxEl || !lightboxImg) return;
  lightboxEl.hidden = true;
  lightboxImg.removeAttribute('src');
  document.body.style.overflow = '';
}

function makeZoomable(img, src) {
  img.classList.add('zoomable');
  img.title = 'Click to view full stored size';
  img.addEventListener('click', () => openLightbox(src));
}

if (lightboxEl) {
  lightboxEl.addEventListener('click', (e) => {
    if (e.target === lightboxEl || e.target.classList.contains('lightbox-close')) {
      closeLightbox();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && lightboxEl && !lightboxEl.hidden) closeLightbox();
  });
}

// ---------- storage ----------

async function load() {
  ({ entries, pages = {} } = await chrome.storage.local.get({
    entries: [],
    pages: {},
  }));
  render();
}

function persist() {
  return chrome.storage.local.set({ entries });
}

// ---------- render ----------

// Only link real page addresses; imported backups may hold other schemes.
function linkableUrl(url) {
  if (typeof url !== 'string') return '';
  try {
    const { protocol } = new URL(url);
    return ['http:', 'https:', 'file:'].includes(protocol) ? url : '';
  } catch {
    return '';
  }
}

function pageLink(url) {
  const href = linkableUrl(url);
  if (!href) return document.createTextNode(url == null ? '' : String(url));
  const a = document.createElement('a');
  a.className = 'page-link';
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  a.textContent = url;
  return a;
}

const groupMeta = (e) => (e.title || '') + (e.lang ? ' · lang: ' + e.lang : '');

function render() {
  listEl.innerHTML = '';
  emptyEl.style.display = entries.length ? 'none' : 'block';

  const groups = groupByUrl();
  const num = numbering(groups);

  for (const [url, items] of groups) {
    const g = document.createElement('section');
    g.className = 'group';

    const head = document.createElement('div');
    head.className = 'group-head';
    const info = document.createElement('div');
    info.className = 'group-info';
    const h = document.createElement('h2');
    h.appendChild(pageLink(url));
    const meta = document.createElement('div');
    meta.className = 'meta no-print';
    meta.textContent = groupMeta(items[0]);
    const printMeta = document.createElement('div');
    printMeta.className = 'meta print-only print-meta';
    info.append(h, meta, printMeta);
    head.appendChild(info);

    const ps = pages[url] && pages[url].screenshot;
    if (ps) {
      const img = document.createElement('img');
      img.className = 'page-shot';
      img.src = ps;
      img.alt = 'Page screenshot';
      makeZoomable(img, ps);
      head.appendChild(img);
    }
    g.appendChild(head);

    items.forEach((e) => g.appendChild(card(e, num.get(e))));
    listEl.appendChild(g);
  }
  updateSelection();
}

function updateSelection() {
  const chosen = selectedEntries();
  const bar = document.getElementById('selection');
  const all = document.getElementById('select-all');
  bar.style.display = entries.length ? 'flex' : 'none';
  all.checked = chosen.length === entries.length;
  all.indeterminate = chosen.length > 0 && chosen.length < entries.length;
  document.getElementById('selection-count').textContent =
    `${chosen.length} of ${entries.length} selected for export`;

  const printNum = numbering(groupByUrl(chosen));
  for (const g of listEl.children) {
    let first = null;
    for (const c of g.querySelectorAll('.card')) {
      const on = isSelected(c.entry);
      if (on && !first) first = c.entry;
      c.classList.toggle('unselected', !on);
      c.querySelector('.select-item input').checked = on;
      c.querySelector('.num').dataset.printNum = printNum.get(c.entry) || '';
    }
    g.classList.toggle('unselected', !first);
    g.querySelector('.print-meta').textContent = first ? groupMeta(first) : '';
  }
}

function card(e, num) {
  const div = document.createElement('div');
  div.className = 'card';
  div.entry = e;

  const imgSide = document.createElement('div');
  if (e.screenshot) {
    const img = document.createElement('img');
    img.src = e.screenshot;
    img.alt = 'Entry screenshot';
    makeZoomable(img, e.screenshot);
    imgSide.appendChild(img);
  }

  const body = document.createElement('div');

  const meta = document.createElement('div');
  meta.className = 'meta';
  const badge = document.createElement('span');
  badge.className = 'num';
  badge.textContent = num;
  const sel = document.createElement('span');
  sel.className = 'sel';
  sel.textContent = e.selector || e.tag || 'element';
  meta.append(badge, sel);
  if (e.lang) {
    const lg = document.createElement('span');
    lg.className = 'lang';
    lg.textContent = e.lang;
    meta.appendChild(lg);
  }
  body.appendChild(meta);

  body.appendChild(field('Current text', (f) => {
    const d = document.createElement('div');
    d.className = 'old';
    d.textContent = e.oldText || '(none)';
    f.appendChild(d);
  }));

  const newField = field('Proposed correction', (f) => {
    const ta = document.createElement('textarea');
    ta.value = e.newText;
    ta.addEventListener('change', () => {
      e.newText = ta.value;
      print.textContent = ta.value;
      persist();
    });
    f.appendChild(ta);
    const print = document.createElement('div');
    print.className = 'print-only new-print';
    print.textContent = e.newText;
    f.appendChild(print);
  });
  body.appendChild(newField);

  const noteField = field('Note', (f) => {
    const inp = document.createElement('input');
    inp.value = e.note || '';
    inp.addEventListener('change', () => {
      e.note = inp.value;
      notePrint.textContent = inp.value;
      persist();
    });
    f.appendChild(inp);
    const notePrint = document.createElement('div');
    notePrint.className = 'print-only';
    notePrint.style.fontSize = '13px';
    notePrint.textContent = e.note || '';
    f.appendChild(notePrint);
  });
  body.appendChild(noteField);

  const row = document.createElement('div');
  row.className = 'row';
  const del = document.createElement('button');
  del.className = 'del';
  del.textContent = 'Delete';
  del.addEventListener('click', () => {
    entries = entries.filter((x) => x.id !== e.id);
    persist().then(render);
  });
  row.appendChild(del);
  body.appendChild(row);

  const select = document.createElement('label');
  select.className = 'select-item no-print';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.checked = isSelected(e);
  box.addEventListener('change', () => {
    if (box.checked) unchecked.delete(selectionKey(e));
    else unchecked.add(selectionKey(e));
    updateSelection();
  });
  select.append(box, document.createTextNode(' Include in export'));

  div.append(imgSide, body, select);
  return div;
}

function field(label, fill) {
  const f = document.createElement('div');
  f.className = 'field';
  const l = document.createElement('div');
  l.className = 'lbl';
  l.textContent = label;
  f.appendChild(l);
  fill(f);
  return f;
}

// ---------- export ----------

function dataUrlToBlob(dataUrl) {
  const [meta, b64] = dataUrl.split(',');
  const mime = /data:(.*?);/.exec(meta)[1];
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({ url, filename, saveAs: false }, () =>
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  );
}

function quote(text) {
  return (text || '_(none)_').split('\n').map((l) => '> ' + l).join('\n');
}

const truncate = (s, n) => {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const escCell = (s) => (s || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const escLink = (s) => (s || '').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
const escCode = (s) => '`' + (s || '').replace(/`/g, "'") + '`';

const escHtml = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\|/g, '&#124;')
    .replace(/\r?\n/g, ' ');

// Markdown has no new-window syntax, so page links are emitted as HTML.
function mdPageLink(url, label) {
  const href = linkableUrl(url);
  if (!href) return escLink(escCell(label));
  return `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${escHtml(label)}</a>`;
}

function groupByUrl(list = entries) {
  const byUrl = new Map();
  for (const e of list) {
    if (!byUrl.has(e.url)) byUrl.set(e.url, []);
    byUrl.get(e.url).push(e);
  }
  return byUrl;
}

// Stable numbering across overview and detail sections.
function numbering(byUrl) {
  const num = new Map();
  let n = 0;
  for (const items of byUrl.values()) for (const e of items) num.set(e, ++n);
  return num;
}

function buildMarkdown(byUrl, num, embed) {
  const imgSrc = (e) =>
    embed ? e.screenshot : `images/${String(num.get(e)).padStart(3, '0')}.png`;
  const included = entries.filter((e) => num.has(e));

  let md = `# Errata — correction proposals\n\n`;
  md += `**Exported:** ${new Date().toLocaleString()} &nbsp;·&nbsp; `;
  md += `**Proposals:** ${included.length}\n\n---\n`;

  md += `\n## Overview\n\n`;
  md += `| # | Page | Selector | Current | Proposed |\n`;
  md += `|---|------|----------|---------|----------|\n`;
  for (const e of included) {
    md += `| ${num.get(e)} | ${mdPageLink(e.url, truncate(e.title || e.url, 30))}` +
      ` | ${escCode(truncate(e.selector, 30))}` +
      ` | ${escCell(truncate(e.oldText, 45))} | ${escCell(truncate(e.newText, 45))} |\n`;
  }

  let gi = 0;
  for (const [url, items] of byUrl) {
    gi++;
    md += `\n---\n\n## ${escLink(items[0].title || url)}\n\n`;
    md += `${mdPageLink(url, url)}${items[0].lang ? ' · `lang: ' + items[0].lang + '`' : ''}`;
    md += ` · ${items.length} proposal${items.length === 1 ? '' : 's'}\n`;

    const ps = pages[url] && pages[url].screenshot;
    if (ps) {
      const src = embed ? ps : `images/site-${String(gi).padStart(3, '0')}.png`;
      md += `\n<p><img src="${src}" width="560" alt="page screenshot"></p>\n`;
    }

    for (const e of items) {
      md += `\n### ${num.get(e)}. ${escCode(e.selector || e.tag || 'element')}\n\n`;
      md += `**Current**\n${quote(e.oldText)}\n\n`;
      md += `**Proposed**\n${quote(e.newText)}\n`;
      if (e.note) md += `\n**Note** — ${e.note}\n`;
      if (e.screenshot) {
        md += `\n<p><img src="${imgSrc(e)}" width="560" alt="screenshot"></p>\n`;
      }
      if (e.note || e.screenshot) md += '\n';
    }
  }
  return md;
}

function exportSelection() {
  const chosen = selectedEntries();
  if (entries.length && !chosen.length) alert('Select at least one proposal to export.');
  return chosen;
}

async function exportMarkdown(embed) {
  const chosen = exportSelection();
  if (!chosen.length) return;
  const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  const dir = `errata-exports/${ts}`;
  const byUrl = groupByUrl(chosen);
  const num = numbering(byUrl);

  if (!embed) {
    let gi = 0;
    for (const url of byUrl.keys()) {
      gi++;
      const ps = pages[url] && pages[url].screenshot;
      if (ps) {
        download(
          dataUrlToBlob(ps),
          `${dir}/images/site-${String(gi).padStart(3, '0')}.png`
        );
      }
    }
    for (const e of chosen) {
      if (!e.screenshot) continue;
      const name = `images/${String(num.get(e)).padStart(3, '0')}.png`;
      download(dataUrlToBlob(e.screenshot), `${dir}/${name}`);
    }
  }
  const md = buildMarkdown(byUrl, num, embed);
  const file = embed ? 'report-embedded.md' : 'report.md';
  download(new Blob([md], { type: 'text/markdown' }), `${dir}/${file}`);
}

// ---------- backup zip / gz (full chrome.storage.local dataset) ----------

const Backup = globalThis.ErrataBackup;

async function exportBackupZip() {
  if (typeof JSZip === 'undefined' || !Backup) {
    alert('Backup libraries failed to load (vendor/jszip.min.js + backup.js).');
    return;
  }
  const chosen = exportSelection();
  if (entries.length && !chosen.length) return;
  let chosenPages = pages;
  if (chosen.length < entries.length) {
    const urls = new Set(chosen.map((e) => e.url));
    chosenPages = Object.fromEntries(Object.entries(pages).filter(([url]) => urls.has(url)));
  }
  const blob = await Backup.zipBackup(JSZip, chosen, chosenPages, {
    appVersion: chrome.runtime.getManifest().version,
  });
  const ts = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 16);
  download(blob, `errata-exports/errata-backup-${ts}.zip`);
}

async function gunzipToText(buffer) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot read .gz (no DecompressionStream)');
  }
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const ab = await new Response(stream).arrayBuffer();
  return new TextDecoder().decode(ab);
}

async function readBackupFromFile(file) {
  if (!Backup) throw new Error('backup.js failed to load');
  const buf = await file.arrayBuffer();
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.zip') || file.type === 'application/zip') {
    return Backup.unzipBackup(JSZip, buf);
  }
  if (
    name.endsWith('.gz') ||
    file.type === 'application/gzip' ||
    file.type === 'application/x-gzip'
  ) {
    const text = await gunzipToText(buf);
    return Backup.parseBackupObject(JSON.parse(text));
  }
  const u8 = new Uint8Array(buf);
  if (u8[0] === 0x50 && u8[1] === 0x4b) return Backup.unzipBackup(JSZip, buf);
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    const text = await gunzipToText(buf);
    return Backup.parseBackupObject(JSON.parse(text));
  }
  throw new Error('Choose an Errata backup .zip or .gz file');
}

async function importBackupFromFile(file) {
  const data = await readBackupFromFile(file);
  const merged = Backup.mergeBackup({ entries, pages }, data);
  entries = merged.entries;
  pages = merged.pages;
  await chrome.storage.local.set({ entries, pages });
  render();
  const parts = [
    `Added ${merged.added} proposal${merged.added === 1 ? '' : 's'}`,
  ];
  if (merged.skipped) {
    parts.push(
      `skipped ${merged.skipped} duplicate id${merged.skipped === 1 ? '' : 's'}`
    );
  }
  if (merged.pagesAdded) {
    parts.push(
      `added ${merged.pagesAdded} page screenshot${merged.pagesAdded === 1 ? '' : 's'}`
    );
  }
  alert(parts.join('; ') + '.');
}

// ---------- toolbar ----------

document.getElementById('export-md').addEventListener('click', () => exportMarkdown(false));
document.getElementById('export-md-embed').addEventListener('click', () => exportMarkdown(true));
document.getElementById('export-zip').addEventListener('click', () => {
  exportBackupZip().catch((err) => alert('Export failed: ' + err.message));
});
document.getElementById('import-zip').addEventListener('click', () => {
  document.getElementById('import-file').click();
});
document.getElementById('import-file').addEventListener('change', async (ev) => {
  const file = ev.target.files && ev.target.files[0];
  ev.target.value = '';
  if (!file) return;
  try {
    await importBackupFromFile(file);
  } catch (err) {
    alert('Import failed: ' + (err && err.message ? err.message : err));
  }
});
document.getElementById('select-all').addEventListener('change', (ev) => {
  unchecked.clear();
  if (!ev.target.checked) for (const e of entries) unchecked.add(selectionKey(e));
  updateSelection();
});
document.getElementById('print').addEventListener('click', () => {
  if (entries.length && !exportSelection().length) return;
  window.print();
});
document.getElementById('clear').addEventListener('click', async () => {
  if (confirm('Delete all stored proposals?')) {
    entries = [];
    pages = {};
    await chrome.storage.local.set({ entries, pages });
    render();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.entries || changes.pages)) load();
});

load();
