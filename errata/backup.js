/**
 * Errata backup format helpers (zip containing errata-backup.json).
 * Loaded by report.html before report.js; also required by Node tests.
 */
(function (root) {
  'use strict';

  const BACKUP_FORMAT = 'errata-backup';
  const BACKUP_VERSION = 1;
  const BACKUP_JSON_NAME = 'errata-backup.json';
  // Backups written before appVersion existed are treated as this version.
  const LEGACY_APP_VERSION = '0.1.16';

  function normalizeAppVersion(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function manifestVersion() {
    const runtime = root.chrome && root.chrome.runtime;
    if (!runtime || typeof runtime.getManifest !== 'function') return '';
    return normalizeAppVersion(runtime.getManifest().version);
  }

  function buildBackupPayload(entries, pages, appVersion) {
    const resolved = normalizeAppVersion(appVersion) || manifestVersion();
    if (!resolved) {
      throw new Error('Cannot export backup without the extension version');
    }
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      appVersion: resolved,
      exportedAt: new Date().toISOString(),
      entries: Array.isArray(entries) ? entries : [],
      pages: pages && typeof pages === 'object' && !Array.isArray(pages) ? pages : {},
    };
  }

  function parseBackupObject(obj) {
    if (!obj || typeof obj !== 'object') {
      throw new Error('Backup is not a JSON object');
    }
    if (obj.format !== BACKUP_FORMAT) {
      throw new Error('Not an Errata backup (missing format: errata-backup)');
    }
    if (typeof obj.version !== 'number' || obj.version > BACKUP_VERSION) {
      throw new Error('Unsupported backup version: ' + obj.version);
    }
    if (!Array.isArray(obj.entries)) {
      throw new Error('Backup entries must be an array');
    }
    const nextPages =
      obj.pages && typeof obj.pages === 'object' && !Array.isArray(obj.pages)
        ? obj.pages
        : {};
    const appVersion = normalizeAppVersion(obj.appVersion) || LEGACY_APP_VERSION;
    return { entries: obj.entries, pages: nextPages, appVersion };
  }

  async function zipBackup(JSZip, entries, pages, opts) {
    const zip = new JSZip();
    const payload = buildBackupPayload(entries, pages, opts && opts.appVersion);
    zip.file(BACKUP_JSON_NAME, JSON.stringify(payload, null, 2));
    // Prefer blob in extension pages; nodebuffer/uint8array for Node tests.
    const type =
      (opts && opts.type) ||
      (typeof window !== 'undefined' ? 'blob' : 'nodebuffer');
    return zip.generateAsync({
      type,
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  }

  async function unzipBackup(JSZip, buffer) {
    const zip = await JSZip.loadAsync(buffer);
    let file = zip.file(BACKUP_JSON_NAME);
    if (!file) {
      const jsonFiles = Object.keys(zip.files).filter(
        (n) => !zip.files[n].dir && /\.json$/i.test(n)
      );
      if (jsonFiles.length === 1) file = zip.file(jsonFiles[0]);
    }
    if (!file) {
      throw new Error('ZIP has no ' + BACKUP_JSON_NAME);
    }
    const text = await file.async('string');
    return parseBackupObject(JSON.parse(text));
  }

  /**
   * Merge imported backup into existing local data.
   * - entries: append imports whose id is not already present; keep existing on id conflict
   * - pages: keep existing URL records; fill missing URLs (and missing screenshot fields) from import
   */
  function mergeBackup(existing, incoming) {
    const curEntries = Array.isArray(existing && existing.entries)
      ? existing.entries.slice()
      : [];
    const curPages =
      existing && existing.pages && typeof existing.pages === 'object'
        ? { ...existing.pages }
        : {};
    const incomingEntries = Array.isArray(incoming && incoming.entries)
      ? incoming.entries
      : [];
    const incomingPages =
      incoming && incoming.pages && typeof incoming.pages === 'object'
        ? incoming.pages
        : {};

    const seen = new Set();
    for (const e of curEntries) {
      if (e && e.id != null) seen.add(String(e.id));
    }

    let added = 0;
    let skipped = 0;
    for (const e of incomingEntries) {
      if (!e || typeof e !== 'object') {
        skipped += 1;
        continue;
      }
      const id = e.id != null ? String(e.id) : '';
      if (id && seen.has(id)) {
        skipped += 1;
        continue;
      }
      if (id) seen.add(id);
      curEntries.push(e);
      added += 1;
    }

    let pagesAdded = 0;
    for (const url of Object.keys(incomingPages)) {
      const inc = incomingPages[url];
      if (!inc || typeof inc !== 'object') continue;
      const have = curPages[url];
      if (!have) {
        curPages[url] = { ...inc };
        pagesAdded += 1;
        continue;
      }
      // Keep existing fields; only fill blanks from import.
      const next = { ...inc, ...have };
      if (!have.screenshot && inc.screenshot) next.screenshot = inc.screenshot;
      if (!have.title && inc.title) next.title = inc.title;
      if (!have.capturedAt && inc.capturedAt) next.capturedAt = inc.capturedAt;
      curPages[url] = next;
    }

    return {
      entries: curEntries,
      pages: curPages,
      added,
      skipped,
      pagesAdded,
    };
  }

  const api = {
    BACKUP_FORMAT,
    BACKUP_VERSION,
    BACKUP_JSON_NAME,
    LEGACY_APP_VERSION,
    buildBackupPayload,
    parseBackupObject,
    zipBackup,
    unzipBackup,
    mergeBackup,
  };

  root.ErrataBackup = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
