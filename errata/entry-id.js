/**
 * Stable correction entry ids: SHA-256 of the selection identity.
 * Loaded by service-worker.js; also required by Node tests.
 */
(function (root) {
  'use strict';

  const ID_FIELDS = ['url', 'topUrl', 'selector', 'tag', 'oldText', 'lang'];

  function normalize(value) {
    if (value == null) return '';
    return String(value).normalize('NFC').replace(/\r\n?/g, '\n').trim();
  }

  function canonicalEntryString(entry) {
    const src = entry || {};
    return JSON.stringify(
      ID_FIELDS.map((field) => {
        let value = normalize(src[field]);
        if (field === 'topUrl' && !value) value = normalize(src.url);
        return [field, value];
      })
    );
  }

  async function computeEntryId(entry) {
    const bytes = new TextEncoder().encode(canonicalEntryString(entry));
    const digest = await root.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  }

  const api = { ID_FIELDS, canonicalEntryString, computeEntryId };
  root.ErrataEntryId = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
