const startBtn = document.getElementById('start');
const reportBtn = document.getElementById('report');
const countEl = document.getElementById('count');
const errEl = document.getElementById('err');

chrome.storage.local.get({ entries: [] }).then(({ entries }) => {
  countEl.textContent = `${entries.length} proposal${entries.length === 1 ? '' : 's'} stored`;
});

/** True for pages where Chrome blocks content scripts / executeScript. */
function isRestrictedTabUrl(url) {
  if (!url) return true;
  const lower = url.toLowerCase();
  if (
    lower.startsWith('chrome://') ||
    lower.startsWith('chrome-extension://') ||
    lower.startsWith('edge://') ||
    lower.startsWith('devtools://') ||
    lower.startsWith('view-source:') ||
    lower.startsWith('chrome-search://') ||
    lower.startsWith('chrome-untrusted://') ||
    lower.startsWith('about:')
  ) {
    return true;
  }
  try {
    const u = new URL(url);
    if (u.hostname === 'chromewebstore.google.com') return true;
    if (u.hostname === 'chrome.google.com' && u.pathname.includes('/webstore')) return true;
  } catch {
    return true;
  }
  return false;
}

async function injectPicker(tabId, { allFrames }) {
  const target = allFrames
    ? { tabId, allFrames: true, matchAboutBlank: true }
    : { tabId };
  await chrome.scripting.executeScript({
    target,
    files: ['picker-coordination.js', 'picker.js'],
  });
}

async function callStart(tabId, { allFrames }) {
  const target = allFrames
    ? { tabId, allFrames: true, matchAboutBlank: true }
    : { tabId };
  await chrome.scripting.executeScript({
    target,
    func: () => {
      if (typeof window.__tcStartFromExtension === 'function') {
        window.__tcStartFromExtension();
      }
    },
  });
}

/**
 * Inject + start on the main frame (must succeed), then best-effort all frames.
 *
 * allFrames inject and start are independent: a failed inject into an opaque
 * subframe must not skip starting frames that already have picker.js (manifest
 * / prior inject), especially about:srcdoc children of the fixture.
 */
async function startPickingOnTab(tabId) {
  await injectPicker(tabId, { allFrames: false });
  try {
    await injectPicker(tabId, { allFrames: true });
  } catch {
    // Opaque iframes can reject the whole allFrames inject; main is already loaded.
  }

  await callStart(tabId, { allFrames: false });
  try {
    await callStart(tabId, { allFrames: true });
  } catch {
    // Top frame also postMessages same-origin children as a fallback.
  }
}

startBtn.addEventListener('click', async () => {
  errEl.style.display = 'none';
  const [tab] =
    (await chrome.tabs.query({ active: true, currentWindow: true })) || [];
  if (!tab?.id) return;

  if (isRestrictedTabUrl(tab.url)) {
    errEl.style.display = 'block';
    return;
  }

  try {
    await startPickingOnTab(tab.id);
    window.close();
  } catch {
    errEl.style.display = 'block';
  }
});

reportBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('report.html') });
  window.close();
});
