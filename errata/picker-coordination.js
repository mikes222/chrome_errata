/**
 * Multi-frame pick/editor coordination for Errata.
 * Loaded before picker.js in the extension, and required by Node regression tests.
 *
 * Keeps claim/pause/epoch rules in one place so iframe re-pick after save stays correct.
 */
(function (root) {
  'use strict';

  function createFrameState(opts) {
    opts = opts || {};
    return {
      id: opts.id || 'frame',
      isTop: !!opts.isTop,
      picking: false,
      paused: false,
      editorOpen: false,
      panelOpen: false,
      closedEpoch: 0,
      coordEpoch: 0,
      activeOpenId: null,
      lastRemoteOpenId: null,
    };
  }

  function nextEpoch(state) {
    state.coordEpoch += 1;
    return state.coordEpoch;
  }

  function newOpenId() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9);
  }

  /** Should this frame accept a claim/pause from another frame? */
  function shouldAcceptClaim(state, msg) {
    msg = msg || {};
    if (msg.epoch != null && msg.epoch <= state.closedEpoch) return false;
    return true;
  }

  function applyClaim(state, msg) {
    msg = msg || {};
    if (!shouldAcceptClaim(state, msg)) {
      return { accepted: false, paused: state.paused };
    }
    state.paused = true;
    return { accepted: true, paused: true };
  }

  function applyEditorClosed(state, msg) {
    msg = msg || {};
    if (msg.epoch != null) {
      state.closedEpoch = Math.max(state.closedEpoch, msg.epoch);
    }
    // Stale close for an older session while a newer editor is open on top.
    if (
      msg.openId &&
      state.activeOpenId &&
      msg.openId !== state.activeOpenId &&
      state.panelOpen
    ) {
      return { accepted: false, paused: state.paused, editorOpen: state.editorOpen };
    }
    state.paused = false;
    if (!state.isTop || !state.panelOpen) {
      state.editorOpen = false;
      if (!state.activeOpenId || (msg.openId && msg.openId === state.activeOpenId)) {
        state.activeOpenId = null;
        state.lastRemoteOpenId = null;
      }
    }
    return { accepted: true, paused: state.paused, editorOpen: state.editorOpen };
  }

  /**
   * Nested-frame click gate. Self-heals stale pause left by a late claim after save.
   * Returns true if the click should proceed to open/delegate the editor.
   */
  function canHandlePickClick(state) {
    if (state.editorOpen) return false;
    if (state.paused && !state.isTop) {
      state.paused = false; // self-heal
    }
    if (state.paused) return false;
    return true;
  }

  /** Child frame builds a delegate payload for the top editor. */
  function buildDelegatePayload(state, entry, rect) {
    const openId = newOpenId();
    const epoch = nextEpoch(state);
    state.paused = true;
    return {
      type: 'tc-open-editor',
      frameKey: state.id,
      openId,
      epoch,
      entry: entry,
      rect: rect,
    };
  }

  /** Top frame opens a remote (iframe-delegated) editor. */
  function openRemoteEditor(state, data) {
    data = data || {};
    if (!state.isTop) return { opened: false, reason: 'not-top' };
    if (!data.entry || !data.rect) return { opened: false, reason: 'bad-payload' };
    // Dedupe only in-flight duplicates while the panel is still open.
    if (data.openId && data.openId === state.lastRemoteOpenId && state.panelOpen) {
      return { opened: false, reason: 'dedupe' };
    }
    state.lastRemoteOpenId = data.openId || null;
    state.activeOpenId = data.openId || null;
    const epoch = data.epoch || nextEpoch(state);
    state.coordEpoch = Math.max(state.coordEpoch, epoch);
    state.editorOpen = true;
    state.panelOpen = true;
    state.paused = false;
    return {
      opened: true,
      claim: { type: 'tc-claim', openId: data.openId, epoch: epoch, frameKey: state.id },
    };
  }

  /** Top frame closes editor and returns broadcast payload for children. */
  function closeEditor(state) {
    const wasOpen = state.editorOpen || state.panelOpen;
    const openId = state.activeOpenId;
    const epoch = state.coordEpoch;
    state.editorOpen = false;
    state.panelOpen = false;
    state.activeOpenId = null;
    state.lastRemoteOpenId = null;
    if (wasOpen) {
      state.closedEpoch = Math.max(state.closedEpoch, epoch);
    }
    return {
      wasOpen: wasOpen,
      closed: {
        type: 'tc-editor-closed',
        openId: openId,
        epoch: epoch,
        frameKey: state.id,
      },
      release: {
        type: 'tc-release',
        openId: openId,
        epoch: epoch,
        frameKey: state.id,
      },
    };
  }

  /**
   * Simulate the reliable regression: iframe pick → top save → late claim →
   * same-text click must be allowed to open again.
   */
  function simulateIframeRepickSequence() {
    const top = createFrameState({ id: 'top', isTop: true });
    const iframe = createFrameState({ id: 'iframe', isTop: false });
    top.picking = true;
    iframe.picking = true;

    const entry = {
      url: 'http://127.0.0.1/iframe-modal-child.html',
      title: 'child',
      oldText: 'fix iframe dialog text',
      selector: 'strong',
      tag: 'strong',
      lang: '',
    };
    const rect = { left: 10, top: 10, width: 100, height: 20, bottom: 30, right: 110 };

    // 1) First pick in iframe → delegate to top
    if (!canHandlePickClick(iframe)) {
      return { ok: false, step: 'first-click-blocked' };
    }
    const payload1 = buildDelegatePayload(iframe, entry, rect);
    if (!iframe.paused) return { ok: false, step: 'delegate-should-pause' };

    const open1 = openRemoteEditor(top, payload1);
    if (!open1.opened) return { ok: false, step: 'first-open-failed', detail: open1 };

    // Child sees claim from top
    applyClaim(iframe, open1.claim);
    if (!iframe.paused) return { ok: false, step: 'claim-should-keep-paused' };

    // 2) Save / close on top
    const closed = closeEditor(top);
    if (!closed.wasOpen) return { ok: false, step: 'close-expected-open' };
    applyEditorClosed(iframe, closed.closed);
    if (iframe.paused) return { ok: false, step: 'should-unpause-after-close' };

    // 3) Late claim from the first session (async SW) must be ignored
    const late = applyClaim(iframe, open1.claim);
    if (late.accepted) return { ok: false, step: 'late-claim-must-be-ignored' };
    if (iframe.paused) return { ok: false, step: 'late-claim-re-paused' };

    // 4) Same text click again must proceed and open editor
    if (!canHandlePickClick(iframe)) {
      return { ok: false, step: 'second-click-blocked' };
    }
    const payload2 = buildDelegatePayload(iframe, entry, rect);
    const open2 = openRemoteEditor(top, payload2);
    if (!open2.opened) {
      return { ok: false, step: 'second-open-failed', detail: open2 };
    }
    if (!top.editorOpen || !top.panelOpen) {
      return { ok: false, step: 'second-editor-not-open' };
    }

    return {
      ok: true,
      openId1: payload1.openId,
      openId2: payload2.openId,
      closedEpoch: iframe.closedEpoch,
    };
  }

  const api = {
    createFrameState,
    nextEpoch,
    newOpenId,
    shouldAcceptClaim,
    applyClaim,
    applyEditorClosed,
    canHandlePickClick,
    buildDelegatePayload,
    openRemoteEditor,
    closeEditor,
    simulateIframeRepickSequence,
  };

  root.ErrataCoordination = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
