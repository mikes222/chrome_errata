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
  await chrome.scripting.executeScript({ target, files: ['picker.js'] });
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
 * executeScript({ allFrames: true }) rejects when *any* subframe is opaque
 * (ads, sandboxed frames, error pages, etc.). Treating that as "page not
 * available" was a false positive on normal http(s) tabs.
 */
async function startPickingOnTab(tabId) {
  await injectPicker(tabId, { allFrames: false });
  await callStart(tabId, { allFrames: false });
  try {
    await injectPicker(tabId, { allFrames: true });
    await callStart(tabId, { allFrames: true });
  } catch {
    // Main frame is already picking; iframe inject is optional.
  }
}

startBtn.addEventListener('click', async () => {
  errEl.style.display = 'none';
  // Prefer the window the user was in (popup attaches to that window).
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
    // Main-frame inject failed (e.g. built-in PDF viewer still on an https URL).
    errEl.style.display = 'block';
  }
});

reportBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('report.html') });
  window.close();
});
