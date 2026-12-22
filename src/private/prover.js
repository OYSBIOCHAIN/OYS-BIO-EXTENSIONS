// The proof, in a worker of this page. The two circuit programs (.wasm) are part of the extension. The proving keys (.zkey) are data of 16 and
// 47 MB: they come from the explorer of OysBio once, are kept by the browser, and count only with the SHA-256 written here.
import { NET } from './net.js';
import { stay } from './wallet.js';
import CIRCUITS from './circuits.json';

// a proof (with the download of its key) that takes longer than this is stopped, so a stalled download cannot keep the wallet unlocked (WC5)
export const PROVE_LIMIT = 15 * 60_000;
let worker = null, seq = 0;
const waiting = new Map();
function get() {
  if (worker) return worker;
  worker = new Worker('private-worker.js');
  worker.onmessage = (e) => {
    const m = e.data || {}, w = waiting.get(m.id);
    if (!w) return;
    if (m.progress) { w.onProgress(m); return; }
    waiting.delete(m.id);
    if (m.ok) w.resolve(m.result); else w.reject(new Error(m.error || 'The proof could not be made.'));
  };
  worker.onerror = (e) => {
    const err = new Error(`The proof could not be made${e && e.message ? `: ${e.message}` : '.'}`);
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
    worker = null;
  };
  return worker;
}
export function prove(shape, input, onProgress = () => {}) {
  const { wasm, zkey } = CIRCUITS.circuits[shape], w = get(), id = ++seq, open = setInterval(stay, 21_000), limit = setTimeout(() => { const x = waiting.get(id); if (x) { waiting.delete(id); x.reject(new Error('The proof took too long and was stopped. Try again.')); } stop(); }, PROVE_LIMIT);
  stay();
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject, onProgress });
    w.postMessage({ id, op: 'prove', input, wasm: { ...wasm, url: chrome.runtime.getURL(`circuits/${wasm.file}`) }, zkey: { ...zkey, url: `${NET.explorer}/vendor/shielded/${zkey.file}` } });
  }).finally(() => { clearInterval(open); clearTimeout(limit); });
}
export function stop() {
  if (!worker) return;
  worker.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error('Stopped.'));
  waiting.clear();
}
