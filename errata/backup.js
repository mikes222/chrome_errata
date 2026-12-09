/**
 * Errata backup format helpers (zip containing errata-backup.json).
 * Loaded by report.html before report.js; also required by Node tests.
 */
(function (root) {
  'use strict';

  const BACKUP_FORMAT = 'errata-backup';
  const BACKUP_VERSION = 1;
  const BACKUP_JSON_NAME = 'errata-backup.json';

  function buildBackupPayload(entries, pages) {
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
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
    return { entries: obj.entries, pages: nextPages };
  }

  async function zipBackup(JSZip, entries, pages, opts) {
    const zip = new JSZip();
    const payload = buildBackupPayload(entries, pages);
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

  const api = {
    BACKUP_FORMAT,
    BACKUP_VERSION,
    BACKUP_JSON_NAME,
    buildBackupPayload,
    parseBackupObject,
    zipBackup,
    unzipBackup,
  };

  root.ErrataBackup = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
