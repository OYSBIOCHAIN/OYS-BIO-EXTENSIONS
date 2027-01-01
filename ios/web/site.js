// The extension's content.js, unchanged, in a world of its own beside each page of the browser: as in Chrome, the page shares the document
// with it and cannot see its variables, nor the handler of the app. Main frame of https pages only. The app reads the origin from WebKit.
(() => {
  if (window.location.protocol !== 'https:' || window !== window.top) return;
  const handler = window.webkit.messageHandlers.oysPage, listeners = [];
  let count = 0;
  const ask = async (m) => JSON.parse(await handler.postMessage(JSON.stringify(m)));
  const hello = () => ask({ hello: 1 }).then((a) => a.doc);
  let doc = hello();
  doc.catch(() => {});
  globalThis.oysTake = async (to, text) => { if (to === (await doc)) { const m = JSON.parse(text); for (const f of listeners) f(m); } };
  const bridge = { runtime: {
    sendMessage: async (msg) => {
      const a = await ask({ doc: await doc, n: ++count, id: msg.id, method: msg.method, ...(msg.params === undefined ? {} : { params: JSON.stringify(msg.params) }) });
      if ('error' in a) throw new Error(a.error);
      return a.r;
    },
    onMessage: { addListener: (f) => { listeners.push(f); } },
  } };
  // the page comes back from the memory of WebKit ("back"): a new name, and the background hears of it, as for a new page
  window.addEventListener('pageshow', (e) => { if (e.isTrusted && e.persisted) { doc = hello(); bridge.runtime.sendMessage({ id: 'hello', method: 'oys_hello', params: [] }).catch(() => {}); } });
  ((chrome) => {
/*CONTENT*/
  })(bridge);
})();
