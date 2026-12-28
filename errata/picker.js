(() => {
  if (window.__tcLoaded) return;
  window.__tcLoaded = true;

  const Z = 2147483647;
  const PAD = 160; // px of page context around the element in the cropped screenshot
  const FRAME_KEY = Math.random().toString(36).slice(2);
  const FRAME_MSG_SOURCE = 'errata-picker';

  const Coord = (typeof globalThis !== 'undefined' && globalThis.ErrataCoordination) || null;
  const frameState = Coord
    ? Coord.createFrameState({ id: FRAME_KEY, isTop: false })
    : null;

  let picking = false;
  let paused = false; // another frame owns the editor
  let editorOpen = false;
  let currentEl = null;
  let remotePick = null; // { entry, rect } when editing a pick delegated from an iframe
  let lastRemoteOpenId = null;
  let activeOpenId = null; // openId for the editor currently shown on top
  let closedEpoch = 0; // ignore claim/pause messages from earlier editor sessions
  let coordEpoch = 0;
  let host, shadow, highlight, label, toast;
  let panel, panelHost, panelShadow; // <dialog> + inner div host for shadow (dialog can't attachShadow)
  let topLayerMode = 'none'; // 'popover' | 'none'

  function syncFrameMeta() {
    if (!frameState) return;
    frameState.isTop = isTopFrame();
    frameState.picking = picking;
    frameState.paused = paused;
    frameState.editorOpen = editorOpen;
    frameState.panelOpen = !!(panel && panel.open);
    frameState.closedEpoch = closedEpoch;
    frameState.coordEpoch = coordEpoch;
    frameState.activeOpenId = activeOpenId;
    frameState.lastRemoteOpenId = lastRemoteOpenId;
  }

  function loadFrameMeta() {
    if (!frameState) return;
    paused = frameState.paused;
    editorOpen = frameState.editorOpen;
    closedEpoch = frameState.closedEpoch;
    coordEpoch = frameState.coordEpoch;
    activeOpenId = frameState.activeOpenId;
    lastRemoteOpenId = frameState.lastRemoteOpenId;
  }

  function nextEpoch() {
    if (Coord && frameState) {
      syncFrameMeta();
      const e = Coord.nextEpoch(frameState);
      coordEpoch = frameState.coordEpoch;
      return e;
    }
    coordEpoch += 1;
    return coordEpoch;
  }

  function isTopFrame() {
    try {
      return window === window.top;
    } catch {
      return true;
    }
  }

  const PANEL_CSS = `
    * { box-sizing: border-box; font-family: -apple-system, "Segoe UI", Arial, sans-serif; }
    :host, .wrap {
      width: 380px; max-width: 90vw;
      background: #fff; color: #1f2937; border-radius: 10px;
      box-shadow: 0 10px 40px rgba(0,0,0,.35); padding: 14px;
      font-size: 13px; pointer-events: auto;
    }
    h3 { margin: 0 0 8px; font-size: 13px; color: #6b7280; font-weight: 600; }
    .orig {
      max-height: 110px; overflow: auto; background: #f3f4f6;
      border: 1px solid #e5e7eb; border-radius: 6px; padding: 8px;
      white-space: pre-wrap; word-break: break-word; margin-bottom: 8px;
    }
    textarea, input {
      width: 100%; border: 1px solid #d1d5db; border-radius: 6px;
      padding: 7px 8px; font-size: 13px; font-family: inherit;
      margin-bottom: 8px; resize: vertical; color: #1f2937; background: #fff;
    }
    textarea { min-height: 70px; }
    textarea:focus, input:focus { outline: 2px solid #e11d48; border-color: #e11d48; }
    .row { display: flex; gap: 8px; justify-content: flex-end; }
    button {
      border: none; border-radius: 6px; padding: 7px 14px;
      font-size: 13px; cursor: pointer; font-family: inherit;
    }
    .save { background: #e11d48; color: #fff; font-weight: 600; }
    .cancel { background: #e5e7eb; color: #374151; }
    .hint { color: #9ca3af; font-size: 11px; margin-top: 6px; }
  `;

  // ---------- UI scaffold ----------

  let debugClicks = 0;
  let debugLast = '';

  function publishDebugState(last) {
    try {
      if (last) debugLast = last;
      const el = document.documentElement;
      // Use data-tc-dbg-* only — never data-tc-editor on <html>, or isOwnUi()
      // matches every node via closest('[data-tc-editor]') and picks die.
      el.setAttribute('data-tc-dbg-picking', picking ? '1' : '0');
      el.setAttribute('data-tc-dbg-paused', paused ? '1' : '0');
      el.setAttribute('data-tc-dbg-editor', editorOpen ? '1' : '0');
      el.setAttribute('data-tc-dbg-panel', panel && panel.open ? '1' : '0');
      el.setAttribute('data-tc-dbg-top', isTopFrame() ? '1' : '0');
      el.setAttribute('data-tc-dbg-clicks', String(debugClicks));
      el.setAttribute('data-tc-dbg-last', debugLast || '');
    } catch (_) { /* ignore */ }
  }

  function ensureHighlightUI() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'tc-root';
    // Manual popover → browser top layer for highlight/toast (above page overlays).
    if (typeof HTMLElement !== 'undefined' && HTMLElement.prototype.showPopover) {
      host.setAttribute('popover', 'manual');
      topLayerMode = 'popover';
    }
    // 0×0 host: avoid full-viewport top-layer hit-testing issues.
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'top: 0',
      'left: 0',
      'width: 0',
      'height: 0',
      'margin: 0',
      'border: none',
      'padding: 0',
      'overflow: visible',
      'background: transparent',
      `z-index: ${Z}`,
    ].join('; ');
    host.style.setProperty('pointer-events', 'none', 'important');
    shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      * { box-sizing: border-box; font-family: -apple-system, "Segoe UI", Arial, sans-serif; }
      .hl {
        position: fixed; pointer-events: none; z-index: ${Z};
        border: 2px solid #e11d48; background: rgba(225, 29, 72, 0.08);
        border-radius: 3px; display: none;
      }
      .lbl {
        position: fixed; pointer-events: none; z-index: ${Z};
        background: #e11d48; color: #fff; font-size: 11px; line-height: 1;
        padding: 4px 6px; border-radius: 3px; display: none; max-width: 320px;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .toast {
        position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
        z-index: ${Z}; background: #111827; color: #fff; font-size: 13px;
        padding: 8px 16px; border-radius: 20px; display: none; pointer-events: none;
      }
    `;
    shadow.appendChild(style);

    highlight = document.createElement('div');
    highlight.className = 'hl';
    label = document.createElement('div');
    label.className = 'lbl';
    toast = document.createElement('div');
    toast.className = 'toast';
    shadow.append(highlight, label, toast);
    document.documentElement.appendChild(host);
  }

  function ensureEditorUI() {
    // Correction UI only in the top frame — nested frames delegate opens here.
    if (!isTopFrame()) return;
    if (panel) return;
    // Correction form is a real modal <dialog> so it can steal focus from a page
    // <dialog showModal>. <dialog> cannot host a shadow root — put a <div> inside.
    panel = document.createElement('dialog');
    panel.id = 'tc-editor';
    panel.setAttribute('data-tc-editor', '1');
    panel.style.cssText = [
      'position: fixed',
      'z-index: ' + Z,
      'margin: 0',
      'border: none',
      'padding: 0',
      'background: transparent',
      'max-width: none',
      'max-height: none',
      'overflow: visible',
    ].join('; ');

    panelHost = document.createElement('div');
    panelHost.setAttribute('data-tc-editor-host', '1');
    panelHost.style.cssText = 'display: block;';
    panelShadow = panelHost.attachShadow({ mode: 'open' });
    const pStyle = document.createElement('style');
    pStyle.textContent = PANEL_CSS;
    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `
      <h3>Original text</h3>
      <div class="orig"></div>
      <h3>Proposed correction</h3>
      <textarea class="new"></textarea>
      <input class="note" placeholder="Note (optional)">
      <div class="row">
        <button type="button" class="cancel">Cancel</button>
        <button type="button" class="save">Save proposal</button>
      </div>
      <div class="hint">Esc — cancel &middot; Ctrl+Enter — save</div>
    `;
    panelShadow.append(pStyle, wrap);
    panel.appendChild(panelHost);

    // Transparent backdrop so the page stays visible; dialog still owns focus.
    const backdropStyle = document.createElement('style');
    backdropStyle.textContent = `
      #tc-editor::backdrop {
        background: transparent;
        pointer-events: none;
      }
    `;
    document.documentElement.appendChild(backdropStyle);

    wrap.addEventListener('click', (e) => e.stopPropagation());
    wrap.querySelector('.cancel').addEventListener('click', (e) => {
      e.preventDefault();
      closeEditor();
    });
    wrap.querySelector('.save').addEventListener('click', (e) => {
      e.preventDefault();
      saveEntry();
    });
    wrap.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); closeEditor(); }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        saveEntry();
      }
    });
    panel.addEventListener('cancel', (e) => {
      e.preventDefault();
      closeEditor();
    });
    panel.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    document.documentElement.appendChild(panel);
  }

  function ensureUI() {
    ensureHighlightUI();
    ensureEditorUI();
    publishDebugState();
  }

  function armPickListeners() {
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('mousedown', suppress, true);
    window.removeEventListener('mouseup', suppress, true);
    window.removeEventListener('dblclick', suppress, true);
    window.removeEventListener('keydown', onKey, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('click', onClick, true);
    window.addEventListener('mousedown', suppress, true);
    window.addEventListener('mouseup', suppress, true);
    window.addEventListener('dblclick', suppress, true);
    window.addEventListener('keydown', onKey, true);
  }

  function showTopLayer() {
    ensureUI();
    if (topLayerMode === 'popover' && host.showPopover) {
      try {
        // Re-open to restack above a <dialog showModal> that entered the top
        // layer after we first opened the popover (common iframe-modal flow).
        if (host.matches(':popover-open')) host.hidePopover();
        host.showPopover();
      } catch (_) {
        try {
          host.showPopover();
        } catch (__) { /* unsupported in this document */ }
      }
    }
  }

  function hideTopLayer() {
    if (!host) return;
    if (topLayerMode === 'popover' && host.hidePopover) {
      try {
        if (host.matches(':popover-open')) host.hidePopover();
      } catch (_) { /* ignore */ }
    }
  }

  // ---------- helpers ----------

  function textOf(el) {
    if (!el) return '';
    const tag = el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return el.value || el.placeholder || '';
    if (tag === 'IMG') return el.alt || '';
    const t = (el.innerText || '').trim();
    return t || el.getAttribute('aria-label') || el.title || (el.textContent || '').trim();
  }

  function selectorOf(el) {
    const parts = [];
    while (el && el !== document.documentElement && parts.length < 6) {
      if (el.id) { parts.unshift('#' + CSS.escape(el.id)); break; }
      let p = el.tagName.toLowerCase();
      const parent = el.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.tagName === el.tagName);
        if (same.length > 1) p += `:nth-of-type(${same.indexOf(el) + 1})`;
      }
      parts.unshift(p);
      el = parent;
    }
    return parts.join(' > ');
  }

  /** Map an element rect into top-level viewport coords (same-origin iframe walk). */
  function viewportRectOf(el) {
    const r = el.getBoundingClientRect();
    let left = r.left;
    let top = r.top;
    let win = window;
    while (win !== win.top) {
      let fe;
      try {
        fe = win.frameElement;
      } catch {
        fe = null;
      }
      if (!fe) break;
      const fr = fe.getBoundingClientRect();
      left += fr.left;
      top += fr.top;
      try {
        win = win.parent;
      } catch {
        break;
      }
    }
    return {
      left,
      top,
      width: r.width,
      height: r.height,
      right: left + r.width,
      bottom: top + r.height,
    };
  }

  function topInnerSize() {
    try {
      return { w: window.top.innerWidth, h: window.top.innerHeight };
    } catch {
      return { w: window.innerWidth, h: window.innerHeight };
    }
  }

  function showToast(msg, ms = 1800) {
    ensureUI();
    showTopLayer();
    toast.textContent = msg;
    toast.style.display = 'block';
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => (toast.style.display = 'none'), ms);
  }

  function moveHighlight(el) {
    const r = el.getBoundingClientRect();
    highlight.style.display = 'block';
    highlight.style.left = r.left + 'px';
    highlight.style.top = r.top + 'px';
    highlight.style.width = r.width + 'px';
    highlight.style.height = r.height + 'px';
    label.style.display = 'block';
    label.textContent = el.tagName.toLowerCase();
    const ly = r.top - 22 < 0 ? r.bottom + 4 : r.top - 22;
    label.style.left = Math.max(0, r.left) + 'px';
    label.style.top = ly + 'px';
  }

  function clearHighlight() {
    if (highlight) highlight.style.display = 'none';
    if (label) label.style.display = 'none';
  }

  function relay(type, extra = {}) {
    try {
      chrome.runtime.sendMessage({ type, frameKey: FRAME_KEY, ...extra });
    } catch (_) { /* extension context gone */ }
  }

  // ---------- pick mode ----------

  function isOwnUi(el) {
    if (!el) return false;
    if (el === host || (host && (el === host || host.contains(el)))) return true;
    if (el === panel || (panel && (el === panel || panel.contains(el)))) return true;
    if (el === panelHost || (panelHost && (el === panelHost || panelHost.contains(el)))) return true;
    const root = el.getRootNode && el.getRootNode();
    if (root && root instanceof ShadowRoot) {
      if (root === shadow || root === panelShadow) return true;
      if (root.host && (root.host === host || root.host === panel || root.host === panelHost)) {
        return true;
      }
    }
    // Only match the real editor chrome — not debug attrs on <html>.
    return !!(
      el.closest &&
      el.closest('#tc-root, #tc-editor, [data-tc-editor-host]')
    );
  }

  function isFrameElement(el) {
    if (!el || !el.tagName) return false;
    const t = el.tagName;
    return t === 'IFRAME' || t === 'FRAME' || t === 'OBJECT' || t === 'EMBED';
  }

  /** Skip our top-layer chrome when resolving the page target under the cursor. */
  function pageElementFromPoint(x, y) {
    const stack = document.elementsFromPoint
      ? document.elementsFromPoint(x, y)
      : [document.elementFromPoint(x, y)];
    for (const el of stack) {
      if (!el || isOwnUi(el)) continue;
      if (isFrameElement(el)) return el; // caller decides whether to ignore frames
      return el;
    }
    return null;
  }

  function onMove(e) {
    if (editorOpen || paused) return;
    const el = pageElementFromPoint(e.clientX, e.clientY);
    if (!el || isFrameElement(el)) {
      clearHighlight();
      return;
    }
    moveHighlight(el);
  }

  function suppress(e) {
    if (editorOpen) return; // let events reach the editor panel
    if (paused) return;
    const el = pageElementFromPoint(e.clientX, e.clientY);
    if (isFrameElement(el) || isOwnUi(el)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }

  function onClick(e) {
    debugClicks += 1;
    publishDebugState('click');
    syncFrameMeta();
    if (Coord && frameState) {
      if (!Coord.canHandlePickClick(frameState)) {
        publishDebugState('click-blocked');
        return;
      }
      loadFrameMeta();
    } else {
      if (editorOpen) return;
      // Nested frames: self-heal stale pause left by a late claim after save.
      if (paused && !isTopFrame()) paused = false;
      if (paused) return;
    }
    const hit = pageElementFromPoint(e.clientX, e.clientY);
    if (!hit || isFrameElement(hit) || isOwnUi(hit)) {
      let stackInfo = '';
      try {
        const stack = document.elementsFromPoint
          ? document.elementsFromPoint(e.clientX, e.clientY)
          : [];
        stackInfo = stack
          .slice(0, 6)
          .map((n) => {
            const id = n.id ? '#' + n.id : '';
            const own = isOwnUi(n) ? '!own' : '';
            return (n.tagName || '?') + id + own;
          })
          .join(',');
      } catch (_) { /* ignore */ }
      publishDebugState(
        'click-miss@' +
          Math.round(e.clientX) +
          ',' +
          Math.round(e.clientY) +
          ':' +
          (hit ? hit.tagName : 'null') +
          ':' +
          stackInfo
      );
      return;
    }
    suppress(e);
    // Prefer caret text node when available, else the hit from the stack.
    let el = null;
    if (document.caretRangeFromPoint) {
      const range = document.caretRangeFromPoint(e.clientX, e.clientY);
      if (range && range.startContainer.nodeType === Node.TEXT_NODE) {
        const p = range.startContainer.parentElement;
        if (p && !isOwnUi(p) && !isFrameElement(p)) el = p;
      }
    }
    if (!el) el = hit;
    if (!el || isOwnUi(el) || isFrameElement(el)) {
      publishDebugState('click-bad-el');
      return;
    }
    publishDebugState('click-open');
    openEditor(el);
  }

  function onKey(e) {
    if (e.key === 'Escape' && picking && !editorOpen) {
      stopPicking({ relayStop: true });
    }
  }

  function postToSameOriginFrames(type, extra = {}) {
    if (!isTopFrame()) return;
    const payload = { source: FRAME_MSG_SOURCE, type, frameKey: FRAME_KEY, ...extra };
    for (const frame of document.querySelectorAll('iframe, frame')) {
      try {
        frame.contentWindow?.postMessage(payload, '*');
      } catch (_) { /* cross-origin or detached */ }
    }
  }

  /** Clear claim/pause locks so picking can continue (same-origin sync + SW fan-out). */
  function broadcastEditorClosed(openId, epoch) {
    const payload = { openId: openId || activeOpenId || null, epoch: epoch || coordEpoch };
    if (payload.epoch) closedEpoch = Math.max(closedEpoch, payload.epoch);
    lastRemoteOpenId = null;
    activeOpenId = null;
    if (isTopFrame()) postToSameOriginFrames('tc-editor-closed', payload);
    relay('tc-editor-closed', payload);
    relay('tc-release', payload);
  }

  function handleEditorClosed(msg) {
    syncFrameMeta();
    if (Coord && frameState) {
      const res = Coord.applyEditorClosed(frameState, msg || {});
      loadFrameMeta();
      if (!res.accepted) return;
      if (!frameState.editorOpen) {
        remotePick = null;
        currentEl = null;
      }
    } else {
      const epoch = msg && msg.epoch;
      if (epoch != null) closedEpoch = Math.max(closedEpoch, epoch);
      if (msg && msg.openId && activeOpenId && msg.openId !== activeOpenId && panel && panel.open) {
        return;
      }
      paused = false;
      if (!isTopFrame() || !(panel && panel.open)) {
        editorOpen = false;
        remotePick = null;
        currentEl = null;
        if (!activeOpenId || (msg && msg.openId && msg.openId === activeOpenId)) {
          activeOpenId = null;
          lastRemoteOpenId = null;
        }
      }
    }
    if (picking) {
      armPickListeners();
      showTopLayer();
    }
    publishDebugState();
  }

  function startPicking({ showStartToast = true, fromParentRelay = false } = {}) {
    ensureUI();
    // Always drop leftover pause/claim locks (delegated iframe saves can leave satellites paused).
    paused = false;
    if (editorOpen && !(panel && panel.open)) {
      editorOpen = false;
      remotePick = null;
      currentEl = null;
    }
    showTopLayer();
    if (picking) {
      armPickListeners();
      publishDebugState();
      // Re-nudge child frames — early return used to skip this, leaving iframes paused.
      if (!fromParentRelay && isTopFrame()) {
        postToSameOriginFrames('tc-start-pick');
        postToSameOriginFrames('tc-editor-closed');
        relay('tc-editor-closed');
      }
      return;
    }
    picking = true;
    armPickListeners();
    publishDebugState();
    if (showStartToast && isTopFrame()) {
      showToast('Click a text to propose a correction. Esc to stop.');
    }
    if (!fromParentRelay && isTopFrame()) {
      postToSameOriginFrames('tc-start-pick');
    }
  }

  function stopPicking({ relayStop = false, fromParentRelay = false } = {}) {
    picking = false;
    paused = false;
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('click', onClick, true);
    window.removeEventListener('mousedown', suppress, true);
    window.removeEventListener('mouseup', suppress, true);
    window.removeEventListener('dblclick', suppress, true);
    window.removeEventListener('keydown', onKey, true);
    clearHighlight();
    closeEditor({ relayRelease: false });
    hideTopLayer();
    if (relayStop) relay('tc-stop-all');
    if (!fromParentRelay && isTopFrame()) {
      postToSameOriginFrames('tc-stop-pick');
    }
  }

  function pauseForOtherFrame(msg) {
    syncFrameMeta();
    if (Coord && frameState) {
      const res = Coord.applyClaim(frameState, msg || {});
      loadFrameMeta();
      if (!res.accepted) return;
    } else if (msg) {
      // Fallback if coordination module failed to load.
      if (msg.epoch != null && msg.epoch <= closedEpoch) return;
    } else {
      paused = true;
    }
    if (!(Coord && frameState)) paused = true;
    clearHighlight();
    if (editorOpen && isTopFrame() && panel && panel.open) {
      // Don't tear down the top editor when a child claims briefly during handoff.
      return;
    }
    if (editorOpen) closeEditor({ relayRelease: false });
  }

  function resumeAfterOtherFrame(msg) {
    if (msg && msg.epoch != null && msg.epoch < closedEpoch) return;
    paused = false;
    if (picking) showTopLayer();
  }

  // ---------- editor ----------

  function focusProposalField() {
    const ta = panelShadow.querySelector('.new');
    if (!ta) return;
    const run = () => {
      try {
        ta.focus({ preventScroll: true });
        ta.select();
      } catch (_) {
        try {
          ta.focus();
          ta.select();
        } catch (__) { /* ignore */ }
      }
    };
    run();
    requestAnimationFrame(run);
  }

  function positionPanel(rect) {
    const viewH = window.innerHeight;
    const viewW = window.innerWidth;
    let top = rect.bottom != null ? rect.bottom + 8 : rect.top + rect.height + 8;
    if (top + 240 > viewH) {
      top = Math.max(8, rect.top - 240 - 8);
    }
    panel.style.top = top + 'px';
    panel.style.left = Math.min(Math.max(8, rect.left), viewW - 396) + 'px';
  }

  function showEditorDialog() {
    ensureEditorUI();
    if (!panel) return;
    const tryShow = () => {
      // closeEditor used to set inline display:none after a non-open close path;
      // showModal() still sets .open but CSS display:none keeps the dialog invisible.
      panel.style.display = '';
      panel.style.visibility = '';
      if (typeof panel.showModal === 'function') {
        if (panel.open) {
          try {
            panel.close();
          } catch (_) { /* ignore */ }
        }
        panel.style.display = '';
        panel.showModal();
        return !!panel.open;
      }
      panel.setAttribute('open', '');
      panel.style.display = 'block';
      return true;
    };
    let shown = false;
    try {
      shown = !!tryShow();
    } catch (_) {
      shown = false;
    }
    if (!shown || (panel && !panel.open)) {
      // showModal can wedge after a prior close — recreate once.
      try {
        if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
      } catch (__) { /* ignore */ }
      panel = null;
      panelHost = null;
      panelShadow = null;
      ensureEditorUI();
      try {
        shown = !!tryShow();
      } catch (___) {
        shown = false;
      }
      if (!shown && panel) {
        panel.style.display = 'block';
        panel.setAttribute('open', '');
      }
    }
    publishDebugState(panel && panel.open ? 'editor-shown' : 'editor-show-failed');
    if (panel && panel.open) focusProposalField();
  }

  function fillEditorForm(orig) {
    panelShadow.querySelector('.orig').textContent =
      orig || '(no text — describe the target in the note)';
    const hint = panelShadow.querySelector('.hint');
    hint.textContent = 'Esc — cancel · Ctrl+Enter — save';
    hint.style.color = '';
    const ta = panelShadow.querySelector('.new');
    ta.value = orig || '';
    panelShadow.querySelector('.note').value = '';
  }

  /** Iframe picks: open the correction UI in the top frame so it isn't clipped. */
  function delegateEditorToTop(el) {
    const rect = viewportRectOf(el);
    const openId =
      Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
    const epoch = nextEpoch();
    const payload = {
      source: FRAME_MSG_SOURCE,
      type: 'tc-open-editor',
      frameKey: FRAME_KEY,
      openId,
      epoch,
      entry: {
        url: location.href,
        title: document.title,
        lang: document.documentElement.lang || '',
        selector: selectorOf(el),
        tag: el.tagName.toLowerCase(),
        oldText: textOf(el),
      },
      rect: {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        bottom: rect.bottom,
        right: rect.right,
      },
    };
    clearHighlight();
    paused = true;
    publishDebugState('delegate');
    try {
      window.top.postMessage(payload, '*');
    } catch (_) { /* cross-origin top */ }
    relay('tc-open-editor', { editor: payload });
  }

  function openEditorFromRemote(data) {
    if (!isTopFrame() || !data || !data.entry || !data.rect) {
      publishDebugState('remote-open-skip');
      return;
    }
    // Dedupe only in-flight duplicates of the same openId (postMessage + SW).
    if (data.openId && data.openId === lastRemoteOpenId && panel && panel.open) {
      publishDebugState('remote-open-dedupe');
      return;
    }
    publishDebugState('remote-open');
    lastRemoteOpenId = data.openId || null;
    activeOpenId = data.openId || null;
    const epoch = data.epoch || nextEpoch();
    coordEpoch = Math.max(coordEpoch, epoch);

    ensureUI();
    // Ensure top stays in pick mode after the delegated save/close cycle.
    if (!picking) startPicking({ showStartToast: false, fromParentRelay: true });
    currentEl = null;
    remotePick = { entry: data.entry, rect: data.rect, openId: data.openId, epoch };
    editorOpen = true;
    paused = false;
    relay('tc-claim', { openId: data.openId, epoch });
    showTopLayer();
    fillEditorForm(data.entry.oldText);
    positionPanel(data.rect);
    showEditorDialog();
  }

  function openEditor(el) {
    // Nested documents clip showModal to the iframe viewport — hand off to top.
    if (!isTopFrame()) {
      delegateEditorToTop(el);
      return;
    }

    const epoch = nextEpoch();
    const openId =
      Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
    currentEl = el;
    remotePick = null;
    activeOpenId = openId;
    lastRemoteOpenId = openId;
    editorOpen = true;
    paused = false;
    relay('tc-claim', { openId, epoch });
    showTopLayer();
    fillEditorForm(textOf(el));
    const r = el.getBoundingClientRect();
    positionPanel({
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      bottom: r.bottom,
      right: r.right,
    });
    // showModal steals focus from any page <dialog showModal> in this frame.
    showEditorDialog();
  }

  function closeEditor({ relayRelease = true } = {}) {
    const wasOpen = editorOpen || !!(panel && panel.open);
    const closingId = activeOpenId || (remotePick && remotePick.openId) || null;
    const closingEpoch =
      (remotePick && remotePick.epoch) || coordEpoch;
    editorOpen = false;
    currentEl = null;
    remotePick = null;
    if (panel) {
      try {
        if (typeof panel.close === 'function' && panel.open) {
          panel.close();
        } else {
          panel.removeAttribute('open');
        }
      } catch (_) {
        try {
          panel.removeAttribute('open');
        } catch (__) { /* ignore */ }
      }
      // Never leave inline display:none on a <dialog> we reopen with showModal —
      // that makes the next open invisible while .open/.editorOpen look fine.
      panel.style.display = '';
      panel.style.visibility = '';
    }
    if (wasOpen && relayRelease) broadcastEditorClosed(closingId, closingEpoch);
    else {
      activeOpenId = null;
      lastRemoteOpenId = null;
    }
    // Re-arm after delegated save/close so nested frames can pick again without refresh.
    if (picking) armPickListeners();
    paused = false;
    publishDebugState('editor-closed');
  }

  async function cropScreenshot(dataUrl, rect) {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = dataUrl;
    });
    const { w: viewW } = topInnerSize();
    const dpr = img.width / viewW;
    const x = Math.max(0, (rect.left - PAD) * dpr);
    const y = Math.max(0, (rect.top - PAD) * dpr);
    const w = Math.min(img.width - x, (rect.width + PAD * 2) * dpr);
    const h = Math.min(img.height - y, (rect.height + PAD * 2) * dpr);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    const ctx = c.getContext('2d');
    ctx.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);

    const m = 5 * dpr;
    const mx = rect.left * dpr - x - m;
    const my = rect.top * dpr - y - m;
    const mw = rect.width * dpr + m * 2;
    const mh = rect.height * dpr + m * 2;
    ctx.fillStyle = 'rgba(225, 29, 72, 0.06)';
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.85)';
    ctx.lineWidth = Math.max(2, 2 * dpr);
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(mx, my, mw, mh, 4 * dpr);
    else ctx.rect(mx, my, mw, mh);
    ctx.fill();
    ctx.stroke();

    return c.toDataURL('image/png');
  }

  async function saveEntry() {
    if (!currentEl && !remotePick) return;
    const saveBtn = panelShadow.querySelector('.save');
    if (saveBtn.disabled) return;
    // Snapshot before closing the dialog for the screenshot.
    const rect = remotePick ? { ...remotePick.rect } : viewportRectOf(currentEl);
    const base = remotePick
      ? { ...remotePick.entry, topUrl: location.href }
      : {
          url: location.href,
          title: document.title,
          lang: document.documentElement.lang || '',
          selector: selectorOf(currentEl),
          tag: currentEl.tagName.toLowerCase(),
          oldText: textOf(currentEl),
        };
    const entry = {
      ...base,
      id: '',
      newText: panelShadow.querySelector('.new').value,
      note: panelShadow.querySelector('.note').value.trim(),
      createdAt: new Date().toISOString(),
      screenshot: '',
    };

    saveBtn.disabled = true;
    const savingTarget = remotePick || currentEl;
    try {
      // The service worker computes the SHA-256 id (see entry-id.js).
      const status = await chrome.runtime.sendMessage({ type: 'tc-entry-id', entry: base });
      if (!status || !status.ok) throw new Error((status && status.error) || 'no entry id');
      if ((remotePick || currentEl) !== savingTarget) {
        saveBtn.disabled = false;
        return;
      }
      if (status.duplicate) {
        const hint = panelShadow.querySelector('.hint');
        hint.textContent =
          'Already saved for this text. The existing proposal was kept; edit or delete it in the report.';
        hint.style.color = '#b91c1c';
        saveBtn.disabled = false;
        return;
      }
      entry.id = status.id;
    } catch (err) {
      saveBtn.disabled = false;
      showToast('Error: ' + err);
      return;
    }
    try {
      // Hide our own UI so it doesn't appear in the screenshot.
      // Keep claim until finally/closeEditor so frames stay paused during capture.
      hideTopLayer();
      if (host) host.style.visibility = 'hidden';
      if (panel && panel.open) panel.close();
      await new Promise((r) => setTimeout(r, 80));
      const cap = await chrome.runtime.sendMessage({ type: 'tc-capture' });
      let pageScreenshot = '';
      if (cap && cap.ok) {
        entry.screenshot = await cropScreenshot(cap.dataUrl, rect);
        pageScreenshot = cap.dataUrl;
      }
      const res = await chrome.runtime.sendMessage({
        type: 'tc-save',
        entry,
        pageScreenshot,
      });
      if (host) host.style.visibility = '';
      showTopLayer();
      // closeEditor below releases claim; toast after so picking is already unlocked
      if (res && res.duplicate) {
        showToast('Already saved for this text; kept the existing proposal', 4000);
      } else {
        showToast(res && res.ok ? `Saved (${res.count} total)` : 'Save failed');
      }
    } catch (err) {
      if (host) host.style.visibility = '';
      showTopLayer();
      showToast('Error: ' + err);
    } finally {
      saveBtn.disabled = false;
      // Always clear editor + release/unpause all frames (delegated iframe picks).
      closeEditor({ relayRelease: true });
      // Nested frames must be able to pick again without a full page reload.
      if (isTopFrame() && picking) {
        postToSameOriginFrames('tc-start-pick');
        armPickListeners();
        publishDebugState();
      }
    }
  }

  window.__tcStartFromExtension = () => startPicking({ showStartToast: true });
  window.__tcStopFromExtension = () => stopPicking({ relayStop: false });

  function handleFrameMsg(msg) {
    if (!msg || !msg.type) return;
    if (msg.type === 'tc-open-editor') {
      const data = msg.editor || msg;
      if (isTopFrame()) openEditorFromRemote(data);
      else if (msg.frameKey && msg.frameKey !== FRAME_KEY) pauseForOtherFrame(msg);
      return;
    }
    if (msg.type === 'tc-editor-closed') {
      handleEditorClosed(msg);
      return;
    }
    if (msg.type === 'tc-claim') {
      if (msg.frameKey && msg.frameKey !== FRAME_KEY) pauseForOtherFrame(msg);
      return;
    }
    if (msg.type === 'tc-release') {
      if (msg.frameKey && msg.frameKey !== FRAME_KEY) resumeAfterOtherFrame(msg);
      return;
    }
    if (msg.type === 'tc-stop-all') {
      if (!msg.frameKey || msg.frameKey !== FRAME_KEY) {
        stopPicking({ relayStop: false, fromParentRelay: true });
      }
    }
  }

  window.addEventListener('message', (e) => {
    const data = e.data;
    if (!data) return;
    // E2E bridge: page/fixture can start picking and read data-tc-* attributes.
    if (data.source === 'errata-e2e') {
      if (data.type === 'start') startPicking({ showStartToast: false });
      else if (data.type === 'stop') stopPicking({ relayStop: false });
      else if (data.type === 'publish') publishDebugState();
      return;
    }
    if (data.source !== FRAME_MSG_SOURCE) return;
    if (data.type === 'tc-start-pick') {
      startPicking({ showStartToast: false, fromParentRelay: true });
    } else if (data.type === 'tc-stop-pick') {
      stopPicking({ relayStop: false, fromParentRelay: true });
    } else if (data.type === 'tc-open-editor') {
      openEditorFromRemote(data);
    } else if (data.type === 'tc-editor-closed') {
      handleEditorClosed(data);
    }
  });

  window.addEventListener('tc-frame-msg', (e) => handleFrameMsg(e.detail));

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'tc-start') {
      startPicking({ showStartToast: true });
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'tc-stop') {
      stopPicking({ relayStop: false });
      sendResponse({ ok: true });
      return;
    }
    if (
      msg.type === 'tc-claim' ||
      msg.type === 'tc-release' ||
      msg.type === 'tc-stop-all' ||
      msg.type === 'tc-open-editor' ||
      msg.type === 'tc-editor-closed'
    ) {
      handleFrameMsg(msg);
      sendResponse({ ok: true });
    }
  });
})();
