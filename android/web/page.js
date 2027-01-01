// Put into every page of the browser before its own code (addDocumentStartJavaScript): the two scripts that the extension adds to a page
// (content.js, then inpage.js), unchanged. The main frame only. The app reads the origin of a message from the WebView, not from here.
(() => {
  const port = window.oysPage;
  try { delete window.oysPage; } catch { /* the app refuses what a frame sends */ }
  if (!port || window !== window.top || window.location.protocol !== 'https:') return;
  const waiting = new Map(), listeners = [], parse = JSON.parse, text = JSON.stringify, send = port.postMessage.bind(port);
  let count = 0, doc = null, early = [];
  port.onmessage = (e) => {
    const m = parse(e.data);
    if (m.doc) { doc = m.doc; for (const q of early) send(text({ ...q, doc })); early = []; return; }
    if (m.m) { for (const f of listeners) f(m.m); return; }
    const w = waiting.get(m.n);
    if (!w) return;
    waiting.delete(m.n);
    if ('error' in m) w.reject(new Error(m.error)); else w.resolve(m.r);
  };
  send('{"hello":1}');
  const bridge = { runtime: {
    sendMessage: (msg) => new Promise((resolve, reject) => { const n = ++count, q = { n, id: msg.id, method: msg.method, ...(msg.params === undefined ? {} : { params: text(msg.params) }) }; waiting.set(n, { resolve, reject }); if (doc) send(text({ ...q, doc })); else early.push(q); }),
    onMessage: { addListener: (f) => { listeners.push(f); } },
  } };
  ((chrome) => {
/*CONTENT*/
  })(bridge);
/*INPAGE*/
})();
