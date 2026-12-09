// Service worker for the Errata extension.
// Handles requests from content scripts:
//   tc-capture  — take a screenshot of the visible tab
//   tc-save     — append a correction entry to chrome.storage.local
//   tc-claim / tc-release / tc-stop-all — multi-frame picker coordination
// This file performs no network access and loads no external code.

async function captureTab(sender) {
  const image = await chrome.tabs.captureVisibleTab(sender.tab.windowId, {
    format: 'png',
  });
  return { ok: true, dataUrl: image };
}

async function saveEntry(entry, pageScreenshot) {
  const { entries } = await chrome.storage.local.get({ entries: [] });
  entries.push(entry);
  await chrome.storage.local.set({ entries });
  if (pageScreenshot) {
    const { pages } = await chrome.storage.local.get({ pages: {} });
    pages[entry.url] = {
      screenshot: pageScreenshot,
      capturedAt: entry.createdAt,
      title: entry.title,
    };
    await chrome.storage.local.set({ pages });
  }
  return { ok: true, count: entries.length };
}

/** Fan a coordination message out to every reachable frame in the sender's tab. */
async function broadcastToTab(sender, msg) {
  if (!sender.tab || sender.tab.id == null) return { ok: false };
  const tabId = sender.tab.id;
  const deliver = async (target) =>
    chrome.scripting.executeScript({
      target,
      func: (payload) => {
        window.dispatchEvent(new CustomEvent('tc-frame-msg', { detail: payload }));
        return true;
      },
      args: [msg],
    });

  // Prefer all frames; if any opaque iframe makes the call reject, still notify main frame.
  try {
    const results = await deliver({ tabId, allFrames: true, matchAboutBlank: true });
    return { ok: true, frames: (results || []).length };
  } catch (err) {
    try {
      const results = await deliver({ tabId });
      return { ok: true, frames: (results || []).length, partial: true };
    } catch (err2) {
      return { ok: false, error: String(err2 || err) };
    }
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  let work;
  if (msg.type === 'tc-capture') {
    work = captureTab(sender);
  } else if (msg.type === 'tc-save') {
    work = saveEntry(msg.entry, msg.pageScreenshot);
  } else if (
    msg.type === 'tc-claim' ||
    msg.type === 'tc-release' ||
    msg.type === 'tc-stop-all' ||
    msg.type === 'tc-open-editor' ||
    msg.type === 'tc-editor-closed'
  ) {
    work = broadcastToTab(sender, msg);
  } else {
    work = Promise.resolve({ ok: false, error: 'unknown message' });
  }

  work.then(sendResponse).catch((err) =>
    sendResponse({ ok: false, error: String(err) })
  );
  return true;
});
