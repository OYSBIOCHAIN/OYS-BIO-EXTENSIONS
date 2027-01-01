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
})();
