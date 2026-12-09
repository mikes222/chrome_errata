const startBtn = document.getElementById('start');
const reportBtn = document.getElementById('report');
const countEl = document.getElementById('count');
const errEl = document.getElementById('err');

chrome.storage.local.get({ entries: [] }).then(({ entries }) => {
  countEl.textContent = `${entries.length} proposal${entries.length === 1 ? '' : 's'} stored`;
});

/** Inject picker into every frame, then start picking in all of them. */
async function startPickingOnTab(tabId) {
  // Ensure the content script is present (tabs open before install/reload, new iframes).
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true, matchAboutBlank: true },
    files: ['picker.js'],
  });
  // chrome.tabs.sendMessage hits the main frame only — start every frame via executeScript.
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true, matchAboutBlank: true },
    func: () => {
      if (typeof window.__tcStartFromExtension === 'function') {
        window.__tcStartFromExtension();
      }
    },
  });
}

startBtn.addEventListener('click', async () => {
  errEl.style.display = 'none';
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) return;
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
