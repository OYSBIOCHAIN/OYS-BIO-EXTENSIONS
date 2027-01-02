// What WebKit on the iPhone needs besides the chrome.* calls. Runs after shim.js, before the wallet's own scripts.
(() => {
  'use strict';
  // the worker of the private page reads the proving keys through the app: worker.js is private-worker.js with that one change
  const Base = window.Worker;
  window.Worker = class Worker extends Base { constructor(url, options) { super(String(url) === 'private-worker.js' ? 'worker.js' : url, options); } };
  // the keyboard neither corrects nor capitalises addresses, names of a wallet and recovery words
  const plain = (e) => {
    const f = e.target;
    if (!(f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement)) return;
    for (const [k, v] of [['autocorrect', 'off'], ['autocapitalize', 'none'], ['spellcheck', 'false']]) if (!f.hasAttribute(k)) f.setAttribute(k, v);
  };
  for (const t of ['pointerdown', 'focusin']) document.addEventListener(t, plain, true);
  // without a camera iOS 16 says "not allowed", and the scanner would tell somebody to allow what is not there
  const media = navigator.mediaDevices;
  if (window.oysNoCamera && media && media.getUserMedia) {
    const ask = media.getUserMedia.bind(media);
    media.getUserMedia = (want) => ask(want).catch((e) => { throw e.name === 'NotAllowedError' ? new DOMException('No camera', 'NotFoundError') : e; });
  }
  // before iOS 26 a field does not take the width of its text (field-sizing): the amount and its unit stay together
  if (CSS.supports('field-sizing', 'content')) return;
  const fit = () => {
    const f = document.getElementById('am');
    if (!f || !f.closest('.s-line')) return;
    f.style.width = '36px';
    f.style.width = `${Math.min(250, Math.max(36, f.scrollWidth))}px`;
  };
  window.addEventListener('input', fit);
  new MutationObserver(fit).observe(document, { childList: true, subtree: true });
})();
