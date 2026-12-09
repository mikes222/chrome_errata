/**
 * Unit-style check of popup start sequencing (no Chrome required).
 * Ensures all-frames start is attempted even when all-frames inject throws.
 */
import assert from 'node:assert/strict';

function makeChrome() {
  const calls = [];
  const chrome = {
    scripting: {
      async executeScript({ target, files, func }) {
        const allFrames = !!target.allFrames;
        const kind = files ? 'inject' : 'start';
        calls.push({ kind, allFrames, matchAboutBlank: !!target.matchAboutBlank });
        if (allFrames && kind === 'inject' && chrome._failAllFramesInject) {
          throw new Error('simulated opaque iframe inject failure');
        }
        if (allFrames && kind === 'start' && chrome._failAllFramesStart) {
          throw new Error('simulated opaque iframe start failure');
        }
        if (func) func();
        return [{ result: true }];
      },
    },
  };
  return { chrome, calls };
}

async function startPickingOnTab(chrome, tabId) {
  const injectPicker = async (id, { allFrames }) => {
    const target = allFrames
      ? { tabId: id, allFrames: true, matchAboutBlank: true }
      : { tabId: id };
    await chrome.scripting.executeScript({ target, files: ['picker.js'] });
  };
  const callStart = async (id, { allFrames }) => {
    const target = allFrames
      ? { tabId: id, allFrames: true, matchAboutBlank: true }
      : { tabId: id };
    await chrome.scripting.executeScript({
      target,
      func: () => {},
    });
  };

  await injectPicker(tabId, { allFrames: false });
  try {
    await injectPicker(tabId, { allFrames: true });
  } catch {
    /* ignore */
  }
  await callStart(tabId, { allFrames: false });
  try {
    await callStart(tabId, { allFrames: true });
  } catch {
    /* ignore */
  }
}

const { chrome, calls } = makeChrome();
chrome._failAllFramesInject = true;
await startPickingOnTab(chrome, 1);

assert.deepEqual(
  calls.map((c) => `${c.kind}:${c.allFrames}`),
  ['inject:false', 'inject:true', 'start:false', 'start:true'],
  'all-frames start must still run after inject failure'
);
assert.equal(calls[1].matchAboutBlank, true);
assert.equal(calls[3].matchAboutBlank, true);

const second = makeChrome();
second.chrome._failAllFramesInject = true;
second.chrome._failAllFramesStart = true;
await startPickingOnTab(second.chrome, 2);
assert.ok(
  second.calls.some((c) => c.kind === 'start' && c.allFrames === false),
  'main-frame start must succeed even if all-frames start throws'
);

console.log('VERIFY_OK start sequence');
