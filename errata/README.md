# Errata

A Chrome extension (Manifest V3) for collecting website text corrections —
like an editor's errata list. Click a text on a page, type the proposed
correction, and the extension stores a cropped screenshot, the original text,
your proposal, the page URL and the DOM selector. Everything stays local —
no account, no server.

## Install

1. Open `chrome://extensions` in Chrome (or `edge://extensions` in Edge).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this `errata` folder.

## Capture proposals

1. Open the website you want to review.
2. Click the extension icon → **Pick text on this page**.
3. Hover over text (it gets highlighted) and click it.
4. A panel opens showing the current text — edit the proposal, optionally add
   a note, then **Save proposal** (or `Ctrl+Enter`).
5. Keep clicking further texts; press `Esc` to stop capturing.

Each entry stores: page URL + title, page language, DOM selector, original
text, proposed text, note, timestamp and a screenshot cropped around the
element (with ~160px of surrounding context and a subtle red marker on the
element in question). Additionally, the full visible viewport is stored once
per page URL and shown as context at the top of each page group in the
report.

## Entry ids

Each new correction gets a stable `id`, so the same text on the same page
produces the same id on any machine. The id is the lowercase hex SHA-256
(Web Crypto) of a canonical string built from these fields, in this order:

1. `url` — URL of the document that contains the element (the iframe's own URL
   for iframe picks)
2. `topUrl` — URL of the top-level page; stored only for iframe picks and equal
   to `url` otherwise
3. `selector`
4. `tag`
5. `oldText`
6. `lang`

Each value is converted to a string (missing values become `""`), normalized to
Unicode NFC, has `\r\n` and `\r` replaced by `\n`, and is trimmed. The canonical
string is the compact JSON array of `[field, value]` pairs in that order,
encoded as UTF-8:

```json
[["url","https://example.com/"],["topUrl","https://example.com/"],["selector","p"],["tag","p"],["oldText","teh quick"],["lang","en"]]
```

Title, proposal, note, timestamp and screenshot are not part of the id. The
service worker computes it in `entry-id.js`, because Web Crypto is unavailable
to content scripts on plain `http://` pages. Differences in the URL (query or
fragment), the DOM structure, or the rendered text give a different id.

If a proposal with the same id is already stored, saving keeps the existing one
and the editor stays open with a notice. Edit or delete the existing proposal in
the report. Ids created by earlier versions are kept unchanged, including when
importing older backups.

## Review & export

Click the extension icon → **Open report / export** (also reachable via
`chrome-extension://<id>/report.html`).

- Edit proposals/notes inline, or delete entries.
- Each proposal has an **Include in export** checkbox below it, and **Select all**
  at the top toggles every proposal. All proposals start checked, and the
  selection lasts only while the report is open. The Markdown export, the backup
  zip and Print / Save as PDF contain only the checked proposals.
- **Clear all** deletes every proposal and page screenshot after a confirmation.
  When some proposals are unchecked, the button reads **Delete selected** and,
  after confirming, deletes only the checked proposals plus page screenshots
  for pages with no proposals left. It is disabled when nothing is checked.
- Click the page URL above a group to open that page in a new tab. The Markdown
  export uses the same new-tab links (as HTML anchors, since Markdown has no
  new-window syntax), and a saved PDF keeps the URL clickable.
- Click a screenshot (entry crop or page viewport) to open it at the **stored**
  resolution in a lightbox — CSS only scales them down in the list. Entry
  images are cropped around the target at capture (+ ~160px pad); page images
  are the full visible tab capture. There is no larger original beyond that.
- **Export Markdown** — downloads a single self-contained
  `Downloads/errata-exports/<timestamp>/report-embedded.md` with screenshots
  inlined as base64, ready to share or view on its own (e.g. Android Studio,
  mail attachments).
- **Export backup (.zip)** — full local dataset (`entries` + `pages`, including
  screenshots / selectors / notes) as `errata-exports/errata-backup-<ts>.zip`.
  Inside the zip: `errata-backup.json` (`format: "errata-backup"`, schema
  `version: 1`, and `appVersion` set to the extension version from
  `manifest.json`, e.g. `"0.1.17"`).
  Built with vendored [JSZip 3.10.2](vendor/NOTICE.md) (no npm/build step).
- **Import backup (.zip / .gz)** — **adds** proposals from a backup into
  `chrome.storage.local` (does not wipe existing data). Skips entries whose `id`
  already exists (keeps the local copy). Page screenshots: keeps existing URLs,
  fills missing ones from the import. Accepts the `.zip` above, or a `.gz` of
  the same JSON (browser `DecompressionStream`). Backups without an
  `appVersion` field are read as version `0.1.16`.
- **Print / Save as PDF** — uses the browser print dialog with a print-friendly layout.

### Backup round-trip test (no browser)

```bat
node errata\tools\test-backup-roundtrip.mjs
```

### Entry id test (no browser)

```bat
node errata\tools\test-entry-id.mjs
```

### Report selection test (no browser)

```bat
node errata\tools\test-report-selection.mjs
```

### Report link test (no browser)

```bat
node errata\tools\test-report-links.mjs
```

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension manifest (MV3) |
| `picker-coordination.js` | Shared multi-frame claim/pause/epoch rules (also used by tests) |
| `picker.js` | Element picker + correction editor (shadow DOM overlay) |
| `service-worker.js` | Screenshot capture + storage writes |
| `entry-id.js` | Stable SHA-256 entry ids shared with Node tests |
| `popup.html` / `popup.js` | Toolbar popup: start picking, open report |
| `report.html` / `report.js` / `report.css` | Review, edit and export all proposals |
| `backup.js` | Backup zip/gz helpers shared with Node tests |
| `vendor/jszip.min.js` | Vendored JSZip 3.10.2 for backup zip I/O |
| `tools/dialog-iframe-fixture.html` | Manual QA page (`showModal` + iframe dialogs) |
| `icons/` | Extension icons (regenerate via `python tools/make_icon.py`) |

## Tests

### Quick start (Windows)

From the **repo root** (`chrome_errata` — the folder that contains `errata/`):

```bat
node errata\tools\test-iframe-repick.mjs
```

You should see `VERIFY_OK iframe-repick regression`. No npm install.

### 1) Node regression (no browser) — run this first

**Repo root:**

```bat
node errata\tools\test-iframe-repick.mjs
```

**Or from `errata/`:**

```bat
cd errata
node tools\test-iframe-repick.mjs
```

macOS/Linux: `node errata/tools/test-iframe-repick.mjs`.

Covers coordination (pick → save → late claim → same-text re-pick) plus live-path
guards: post-save `tc-start-pick` re-arm, debug attributes must not poison
`isOwnUi`, and `closeEditor` must not leave `display:none` on `#tc-editor`
(plain-page second open stayed invisible).

### 2) Optional Selenium e2e (live extension in Chrome)

Requires `pip install "selenium>=4.34"` (BiDi webextension install; Chrome 137+
ignores `--load-extension`).

**Repo root:**

```bat
python errata\tools\e2e_iframe_repick.py
```

**Or from `errata/`:**

```bat
cd errata
python tools\e2e_iframe_repick.py
```

Loads unpacked `errata/` against `tools/dialog-iframe-fixture.html`, then:
plain-page pick → save → pick again (asserts `#tc-editor.open` and not
`display:none`), then the same for the iframe dialog. Success:
`VERIFY_OK e2e iframe-repick`.

## Notes & limitations

- Works on in-page `<dialog showModal>` / modal overlays: the picker UI uses the
  browser **top layer** (Popover API) so the highlight and correction panel sit
  above modal dialogs while you still click page text and capture screenshots.
- Works inside **iframes** (same-origin and cross-origin): the content script
  runs in all frames (`all_frames` + `match_about_blank`). Starting a pick
  broadcasts to every frame; only one frame owns the editor at a time (no
  duplicate toasts / fighting highlights). Same-origin iframe screenshots map
  coordinates into the top viewport; cross-origin crops are best-effort.
- **Cannot** pick text from native `alert` / `confirm` / `prompt` dialogs —
  those are not page DOM and are blocked to extensions.
- Cannot run on `chrome://` pages, the Chrome Web Store, or the built-in
  PDF viewer (Chrome restriction).
- Closed shadow DOM internals are not readable; open shadow usually works via
  normal hit-testing.
- The screenshot captures the visible viewport cropped around the element —
  scroll so the target text is visible before saving.
- Data lives in `chrome.storage.local` (unlimited quota granted). Clearing
  browsing data with "hosted app data"/extension data included will remove it —
  export regularly.
