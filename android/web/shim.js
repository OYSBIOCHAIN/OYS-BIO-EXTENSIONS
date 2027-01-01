// The chrome.* calls of the wallet, in the Android app. This file runs first in every page of the wallet (popup.html, app.html and
// core.html, the page that runs background.js). The app's own code carries the messages between these pages and the site in the browser
// (java/bio/oys/wallet/Router.java) and says who sent them; nothing here decides that.
(() => {
  'use strict';
  const native = window.oysNative;
  if (!native) throw new Error('OysBio Wallet runs inside its own app.');
  const CORE = location.pathname === '/core.html';
  const ID = 'bio.oys.wallet', BASE = `${location.origin}/`;
  const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
  const post = (m) => native.postMessage(JSON.stringify(m));
  const waiting = new Map();
  let count = 0;
  // one question to the app, one answer: { r } or { error }
  const ask = (m, note) => new Promise((resolve, reject) => {
    const n = ++count;
    waiting.set(n, { resolve, reject });
    if (note) note(n);
    post({ ...m, n });
  });
  const event = () => {
    const list = new Set();
    return { addListener: (f) => { list.add(f); }, removeListener: (f) => { list.delete(f); }, hasListener: (f) => list.has(f), fire: (...a) => { for (const f of [...list]) { try { f(...a); } catch (e) { console.error(e); } } } };
  };
  const onMessage = event(), onChanged = event(), onWindowRemoved = event(), onTabRemoved = event(), onAlarm = event();
  const handlers = {
    answer: (m) => { const w = waiting.get(m.n); if (!w) return; waiting.delete(m.n); if ('error' in m) w.reject(new Error(m.error)); else w.resolve(m.r); },
  };
  native.onmessage = (e) => { const m = JSON.parse(e.data), h = handlers[m.t]; if (h) h(m); };

  // ---- the five OysBio hosts are read by the app itself, as the extension reads them through its host permissions ----
  const HOSTS = new Set(['https://rpc.oys.bio', 'https://testnet-rpc.oys.bio', 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio', 'https://email.oys.bio']);
  const webFetch = window.fetch.bind(window);
  const bytesOf = (b64) => { const s = atob(b64), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  window.fetch = async (input, init = {}) => {
    const asked = input instanceof Request ? input : null;
    const url = new URL(asked ? asked.url : String(input), location.href);
    if (!HOSTS.has(url.origin)) return webFetch(input, init);
    const method = String(init.method || (asked ? asked.method : 'GET')).toUpperCase();
    const headers = Object.fromEntries(new Headers(init.headers || (asked ? asked.headers : undefined)));
    let body = init.body ?? null;
    if (body === null && asked && method !== 'GET') body = await asked.text();
    if (body !== null && typeof body !== 'string') throw new TypeError('This request cannot be sent by the app.');
    const signal = init.signal || (asked ? asked.signal : null);
    if (signal) signal.throwIfAborted();
    let id = 0, stop = null;
    const answer = ask({ t: 'http', url: url.href, method, headers, body }, (n) => { id = n; });
    const ended = signal ? new Promise((_, reject) => { stop = () => { waiting.delete(id); post({ t: 'abort', id }); reject(signal.reason); }; signal.addEventListener('abort', stop, { once: true }); }) : null;
    try {
      const r = await (ended ? Promise.race([answer, ended]) : answer).catch((e) => { throw signal && signal.aborted ? signal.reason : new TypeError(e.message); });
      const out = new Response([101, 204, 205, 304].includes(r.status) ? null : bytesOf(r.body), { status: r.status, headers: r.headers });
      Object.defineProperty(out, 'url', { value: url.href });
      return out;
    } finally { if (stop) signal.removeEventListener('abort', stop); }
  };

  const runtime = { id: ID, lastError: undefined, onMessage, getURL: (p = '') => BASE + String(p).replace(/^\//, ''), getManifest: () => clone(window.OYS_MANIFEST) };
  // no notifications and no side panel in this version: the wallet's own checks for them find nothing
  const permissions = { contains: async () => false, request: async () => false };
  const chrome = { runtime, permissions };
  Object.defineProperty(window, 'chrome', { value: chrome, configurable: true });

  if (CORE) core(); else page();
  post({ t: 'hello' });

  // ======== core.html: the background ========
  function core() {
    // what the pages are told of a change: that it happened; the values only of these keys (never the box, the vault or its key)
    const TOLD = new Set(['network', 'selected', 'activity']);
    const change = (area, k, was, now) => {
      const c = { full: {}, told: {} };
      if (was !== undefined) c.full.oldValue = JSON.parse(was);
      if (now !== undefined) c.full.newValue = JSON.parse(now);
      if (area === 'local' && TOLD.has(k)) c.told = c.full;
      else if (now !== undefined) c.told = { newValue: true };
      return c;
    };
    const tell = (area, list) => {
      if (!list.length) return;
      onChanged.fire(Object.fromEntries(list.map(([k, c]) => [k, c.full])), area);
      post({ t: 'changed', area, changes: Object.fromEntries(list.map(([k, c]) => [k, c.told])) });
    };
    // one area: the values as JSON text in this page's memory. write(set, del) keeps them on the phone first (local only)
    const area = (name, loaded, write) => {
      const d = new Map();
      const ready = loaded.then((o) => { for (const [k, v] of Object.entries(o)) d.set(k, v); });
      let turn = ready;
      const commit = (make) => {
        const run = turn.then(async () => {
          const { set, del } = make();
          if (write && (Object.keys(set).length || del.length)) await write(set, del);
          const list = [];
          for (const [k, v] of Object.entries(set)) { const was = d.get(k); d.set(k, v); if (was !== v) list.push([k, change(name, k, was, v)]); }
          for (const k of del) { const was = d.get(k); if (d.delete(k)) list.push([k, change(name, k, was, undefined)]); }
          tell(name, list);
        });
        turn = run.catch(() => {});
        return run;
      };
      return {
        async get(keys) {
          await ready;
          const o = {}, one = (k, other) => { if (d.has(k)) o[k] = JSON.parse(d.get(k)); else if (other !== undefined) o[k] = clone(other); };
          if (keys == null) for (const k of d.keys()) one(k);
          else if (typeof keys === 'string') one(keys);
          else if (Array.isArray(keys)) for (const k of keys) one(k);
          else for (const [k, v] of Object.entries(keys)) one(k, v);
          return o;
        },
        set: (o) => { const set = {}; for (const [k, v] of Object.entries(o)) { const s = JSON.stringify(v); if (s !== undefined) set[k] = s; } return commit(() => ({ set, del: [] })); },
        remove: (keys) => { const del = [].concat(keys); return commit(() => ({ set: {}, del })); },
        clear: () => commit(() => ({ set: {}, del: [...d.keys()] })),
        setAccessLevel: async () => {},
      };
    };
    const local = area('local', ask({ t: 'local.load' }), (set, del) => ask({ t: 'local.write', set, del }));
    const session = area('session', Promise.resolve({}), null); // gone with this page: the wallet is locked when the app starts again
    chrome.storage = { local, session, onChanged };

    // what a page of the wallet may do with the session: its own small marks, never the open vault
    const CLOSED = new Set(['vault', 'keyRaw', 'pending', 'touched', 'windowId']);
    const openKeys = (keys) => [].concat(keys).filter((k) => typeof k === 'string' && !CLOSED.has(k));
    handlers.session = async (m) => {
      try {
        let r = {};
        if (m.op === 'get') r = await session.get(openKeys(m.arg));
        else if (m.op === 'set') await session.set(Object.fromEntries(Object.entries(m.arg || {}).filter(([k]) => !CLOSED.has(k))));
        else if (m.op === 'remove') await session.remove(openKeys(m.arg));
        post({ t: 'reply', ref: m.ref, r });
      } catch (e) { post({ t: 'reply', ref: m.ref, error: String(e && e.message) }); }
    };

    handlers.msg = (m) => {
      let done = false;
      const respond = (r) => { if (done) return; done = true; post({ t: 'reply', ref: m.ref, r: r === undefined ? null : r }); };
      if (m.params !== undefined) { try { m.msg.params = JSON.parse(m.params); } catch { respond({ error: { code: -32602, message: 'The parameters could not be read.' } }); return; } }
      onMessage.fire(m.msg, m.sender, respond);
    };

    chrome.windows = { create: ({ url }) => ask({ t: 'window.create', url }), update: (id) => ask({ t: 'window.update', id }), onRemoved: onWindowRemoved };
    handlers['window.removed'] = (m) => onWindowRemoved.fire(m.id);
    chrome.tabs = { query: () => ask({ t: 'tabs' }), sendMessage: (tab, msg, o) => ask({ t: 'tab.send', tab, msg, doc: (o && o.documentId) || null }), onRemoved: onTabRemoved };
    handlers['tab.removed'] = (m) => onTabRemoved.fire(m.id);

    const alarms = new Map();
    const ring = (name) => { const a = alarms.get(name); if (!a) return; a.scheduledTime = Date.now() + a.periodInMinutes * 60_000; onAlarm.fire({ name, scheduledTime: Date.now(), periodInMinutes: a.periodInMinutes }); };
    chrome.alarms = {
      get: async (name) => { const a = alarms.get(name); return a ? { name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes } : undefined; },
      create: (name, { periodInMinutes }) => { const old = alarms.get(name); if (old) clearInterval(old.timer); alarms.set(name, { periodInMinutes, scheduledTime: Date.now() + periodInMinutes * 60_000, timer: setInterval(() => ring(name), periodInMinutes * 60_000) }); },
      onAlarm,
    };
    // the app is in front again: the lock time is looked at now, not at the next minute
    handlers.wake = () => { for (const name of alarms.keys()) ring(name); };

    let badge = '';
    chrome.action = { setBadgeText: async ({ text }) => { if (text !== badge) { badge = text; post({ t: 'badge', text: String(text || '') }); } }, setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {} };
    window.oysCoreReady = () => post({ t: 'ready' });
  }

  // ======== popup.html and app.html ========
  function page() {
    runtime.sendMessage = (msg) => ask({ t: 'send', msg });
    const session = (op) => (arg) => ask({ t: 'session', op, arg });
    chrome.storage = { session: { get: session('get'), set: session('set'), remove: session('remove') }, onChanged };
    handlers.changed = (m) => onChanged.fire(m.changes, m.area);
    chrome.windows = { getCurrent: async () => ({ id: 0 }) };
    window.close = () => post({ t: 'close' });

    // addresses and hashes are copied as plain text; everything else (words, keys) is marked as a secret for the system
    const plain = (s) => /^(0x[0-9a-fA-F]{1,128}|https:\/\/\S+|[a-z0-9-]{1,40})$/.test(s);
    const writeText = async (s) => { const text = String(s); await ask({ t: 'copy', text, secret: !plain(text) || /^(0x)?[0-9a-fA-F]{64}$/.test(text) }); };
    Object.defineProperty(navigator, 'clipboard', { value: Object.freeze({ writeText }), configurable: true });

    // "save as" of a list (app.html): the system's own file window takes the text
    const blobs = new Map(), make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL), click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (b) => { const u = make(b); if (b instanceof Blob) blobs.set(u, b); return u; };
    URL.revokeObjectURL = (u) => { blobs.delete(u); drop(u); };
    HTMLAnchorElement.prototype.click = function () {
      const b = this.download && blobs.get(this.href);
      if (!b) return click.call(this);
      b.text().then((text) => ask({ t: 'save', name: this.download, text })).catch(() => {});
      return undefined;
    };

    // a screen that the extension opens in a tab (scanner, keystore file) opens in this window, with its full width
    document.addEventListener('click', (e) => {
      const a = e.target instanceof Element && e.target.closest('a[href^="popup.html?view="]');
      if (a && !a.getAttribute('href').includes('in=panel')) a.setAttribute('href', `${a.getAttribute('href')}&in=panel`);
    }, true);

    // the Back button of the phone: what is open on top first, then the screen's own way back. false: nothing to go back to
    const BACK = ['.pw-veil .pw-acts .btn', '[data-act="net-menu"][aria-expanded="true"]', '[data-act="mail-menu"][aria-expanded="true"]', '#net-sheet .sheet-x', '#pick-sheet .sheet-x', '[data-act="nm-cancel"]', '[data-act="mail-cancel"]', '[role="dialog"] [aria-label="Close"]',
      '.ct-ib[aria-label^="Back to"]', '.pill.back', '[data-act="name-skip"]', '[data-test="iw-back"]', '.row .btn.ghost[data-act="go"]', '.btn[data-act="go"][data-view="home"]'];
    const seen = (el) => el.getClientRects().length > 0 && !el.disabled;
    handlers.back = (m) => {
      const app = document.getElementById('app'), screen = app && app.dataset.screen;
      let el = null;
      if (!['approve', 'home', 'unlock', 'welcome'].includes(screen) || document.querySelector('.sheet-wrap')) for (const s of BACK) { el = [...document.querySelectorAll(s)].find(seen); if (el) break; }
      if (el) el.click();
      post({ t: 'back', id: m.id, ok: !!el });
    };
  }
})();
