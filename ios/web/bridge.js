// window.oysNative for shim.js (the file of android/web, unchanged), made of what WebKit gives: a handler that takes text, and a function that
// the app calls. Each document names itself, so an answer for a page that is gone reaches nobody.
(() => {
  'use strict';
  const handler = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.oysNative;
  if (!handler) return;
  const doc = crypto.randomUUID(), native = { onmessage: null, postMessage: (s) => handler.postMessage(doc + s) };
  Object.defineProperty(window, 'oysNative', { value: native });
  Object.defineProperty(window, 'oysTake', { value: (to, s) => { if (to === doc && native.onmessage) native.onmessage({ data: s }); } });
})();
