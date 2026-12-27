// What came in for the account (0.10.0): background.js runs look() once a minute, with the alarm of the auto-lock, so the wallet wakes up no
// more often than before. Rules and words are in core/inbox.js.
//   - Locked or not: the messages that the chain addresses to the account (public ones, and locked ones sent from a wallet), and what waits
//     for it in the private vault. Both are read by address, as anybody can.
//   - Unlocked only: messages that the relay put on the chain without naming anybody (opened with the chat keys, made here from one signature
//     of the fixed text, held for this look only) and private transfers to the account's private address (its keys, likewise). Every second
//     minute, the private balance being the heavier reading.
//   - The account is the one selected when the wallet was last open, kept in the browser's memory (storage.session) after it locks.
import * as cc from './private/app/lib/chat-crypto.js';
import * as sc from './private/app/lib/shielded-client.js';
import { NETWORKS } from './core/networks.js';
import { chatFinds, transferFinds, waitingFind, addItems, forAccount, badgeText, markRead, alertOf, alertOfMany, markOf, newSalt } from './core/inbox.js';

const LIST = 'inbox', MARKS = 'inboxMarks', SEALED = 'inboxSealed', WATCH = 'inboxWatch', SETTINGS = 'alerts';
const SALT = 'inboxSalt';
const PRIVATE_EVERY = 2 * 60_000;
const SEALED_PAGES = 5; // pages of the relay's list read at one look, back to what was seen before
const read = async (base, path) => {
  const r = await fetch(base + path, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status}`);
  return r.json();
};

export function makeWatch({ L, S, current, local, sealWithKey, openWithKey, notify = null }) {
  // mail (0.10.21): the "New email" switch; on unless the user turned it off
  const settings = async () => ({ watch: true, desktop: false, mail: true, ...((await L.get(SETTINGS))[SETTINGS] || {}) });
  async function show(list) {
    try {
      await chrome.action.setBadgeText({ text: badgeText(list) });
      await chrome.action.setBadgeBackgroundColor({ color: '#B6F36A' });
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#062320' });
    } catch { /* a browser without a badge */ }
  }
  // only what is new in the list is announced; several at one look make one alert (internal review 21 Dec 2026)
  // OYS-820: the random salt of this device for the ids of the list and of the alerts
  async function saltOf() {
    let s = (await L.get(SALT))[SALT];
    if (!/^[0-9a-f]{64}$/.test(String(s || ''))) { s = newSalt(); await L.set({ [SALT]: s }); }
    return s;
  }
  // OYS-782: the head of the wallet's own node; null when it does not answer (then nothing is clamped, as before)
  async function headOf(n) {
    try {
      const r = await fetch(n.rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', cache: 'no-store', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }), signal: AbortSignal.timeout(15_000) });
      const h = parseInt((await r.json()).result, 16);
      return Number.isSafeInteger(h) && h >= 0 ? h : null;
    } catch { return null; }
  }
  async function put(fresh) {
    if (!fresh.length) return;
    const was = (await S.get(LIST))[LIST] || [], known = new Set(was.map((i) => i.id)), added = [];
    for (const i of fresh) if (!known.has(i.id)) { known.add(i.id); added.push(i); }
    if (!added.length) return;
    const list = addItems(was, added);
    await S.set({ [LIST]: list });
    await show(list);
    if ((await settings()).desktop && notify) {
      if (added.length === 1) notify(added[0].id, alertOf(added[0]));
      else notify(`${added[0].chainId}:${added.every((i) => i.kind === 'mail') ? 'mail' : added.every((i) => i.kind === 'public' || i.kind === 'private') ? 'chat' : 'transfer'}:many-${Date.now()}`, alertOfMany(added));
    }
  }

  // one look at a time: a slow one (the private balance) is never overtaken by the next alarm, so marks never go back (internal review
  // 21 Dec 2026)
  let running = null;
  function look() {
    if (!running) running = lookOnce().finally(() => { running = null; });
    return running;
  }
  // one network: the one the wallet is on when it is OysBio's, else OysBio Chain
  async function lookOnce() {
    const set = await settings();
    if (!set.watch) return;
    const l = await local();
    if (!l.box) return;
    const { s, account, address } = await current();
    const kept = (await S.get(WATCH))[WATCH] || null;
    const me = address ? address.toLowerCase() : kept;
    if (address && kept !== me) await S.set({ [WATCH]: me });
    if (!me) return;
    const n = l.network === 'testnet' ? NETWORKS.testnet : NETWORKS.mainnet, base = `${n.explorer}/api`, mk = markOf(n.id, me);
    const marks = (await L.get(MARKS))[MARKS] || {}, mine = { ...(marks[mk] || {}) };
    const found = [], salt = await saltOf(), head = await headOf(n);
    // messages the chain addresses to me
    try {
      const r = await read(base, `/chat/messages?addr=${me}&dir=in`);
      const f = chatFinds(r.messages || [], { me, chainId: n.id, mark: mine.chat ?? null, head, salt, open: (m) => { const p = cc.readPublic(m.data); return { from: String(m.from).toLowerCase(), public: !!p, text: p ? p.m : '' }; } });
      found.push(...f.items);
      mine.chat = f.seen;
    } catch { /* the next minute */ }
    const due = Date.now() - (mine.privAt || 0) > PRIVATE_EVERY - 5_000;
    // what waits for me in the vault
    if (due) {
      try {
        const w = await read(`${base}/shielded`, `/waiting/${me}`).catch((e) => (/: 404$/.test(e.message) ? { amount: '0' } : Promise.reject(e)));
        const f = waitingFind(w.amount, { me, chainId: n.id, mark: mine.waiting ?? null, format: sc.show, salt });
        found.push(...f.items);
        mine.waiting = f.seen;
      } catch { /* the next time */ }
    }
    if (account && account.address.toLowerCase() === me) {
      // messages of the relay that my chat keys open: only when I published a key (else nobody can lock one for me)
      try {
        const k = await read(base, `/chat/key?addr=${me}`);
        if (k.valid && k.key) {
          const keys = cc.keysFrom(await account.signMessage({ message: cc.keyText(me) }));
          if (keys.bundleHex === String(k.key).toLowerCase()) {
            // newest first, page after page back to the block seen before (at most SEALED_PAGES: a long pause skips the oldest)
            const all = [];
            let before = '';
            for (let i = 0; i < SEALED_PAGES; i++) {
              const r = await read(base, `/chat/sealed${before}`);
              all.push(...(r.messages || []));
              const next = Number(r.next) || 0;
              if (mine.sealed === undefined || next <= 0 || next <= mine.sealed) break;
              before = `?before=${next}`;
            }
            const opened = new Map();
            if (mine.sealed !== undefined) for (const m of all) if (Number(m.block) > mine.sealed) opened.set(m, await openSealed(base, m, me, keys));
            const f = chatFinds(all, { me, chainId: n.id, mark: mine.sealed ?? null, kind: 'sealed', head, salt, open: (m) => opened.get(m) || null });
            found.push(...f.items);
            mine.sealed = f.seen;
          }
        } else if (!k.key && mine.sealed === undefined) mine.sealed = 0; // no key yet: nothing can be locked for me, so all that opens later is new
      } catch { /* the next minute */ }
      // private transfers to my private address
      if (due && s.keyRaw) {
        try {
          const f = await transfers(n, base, account, me, await sealedMark(s.keyRaw, mk), mine.privTag, salt);
          found.push(...f.items);
          if (!f.same) await keepSealed(s.keyRaw, mk, f.seen);
          mine.privTag = f.tag;
        } catch { /* the next time */ }
      }
    }
    if (due) mine.privAt = Date.now();
    await L.set({ [MARKS]: { ...marks, [mk]: mine } });
    await put(found);
  }

  // a sealed message: who wrote it, when the signature fits a key that the writer published; null when it is not for me
  async function openSealed(base, m, me, keys) {
    const o = cc.open(m.data, keys);
    if (!o) return null;
    if (String(o.body.f).toLowerCase() === me) return { from: me, public: false, text: '' }; // my own, also when the writer's key cannot be read
    let check = 'unsigned';
    try {
      const k = await read(base, `/chat/key?addr=${String(o.body.f).toLowerCase()}&all=1`);
      check = cc.checkFrom(o, { onChain: null, me, senderKeys: (k.keys || []).map((x) => ({ key: x.key, block: Number(x.block) })), block: Number(m.block), chain: null });
    } catch { /* unknown writer */ }
    if (check === 'not-mine') return null;
    return { from: check === 'ok' ? String(o.body.f).toLowerCase() : null, public: false, text: '' };
  }

  // the private balance of version 2: the signed state, the list of private addresses, the pages, my notes. -> { items, seen, tag, same }
  // tag: what the signed state says of the pages and the list; while it stays the same nothing new came, and nothing is read or signed
  // again (internal review 21 Dec 2026: every look read the whole book)
  async function transfers(n, base, account, me, mark, known, salt) {
    sc.useChain(n.id);
    const svc = sc.service(`${base}/shielded`);
    const info = await svc.get('/info');
    if (!info.open || !info.final || info.chainId !== n.id) return { items: [], seen: mark, tag: known };
    const state = sc.checkStatement(await svc.get('/statement'), { chainId: n.id });
    // OYS-573: signatures alone do not tell which of two ledgers it is. Nothing is announced before the anchor contract on the chain has the same step
    // in a final block, read from the wallet's own node: on its way to the chain the marks stay and the next look asks again; another step there, or a
    // chain that cannot be read, throws, and nothing is told.
    if ((await sc.checkAnchor(state, { chainId: n.id, call: (m, p) => sc.rpcAt(n.rpc, m, p) })) !== 'ok') return { items: [], seen: mark, tag: known, same: true };
    const tag = [state.feed.pages, state.feed.chain, state.feed.open, state.tree.root, state.tree.size, state.registrations.count].join('|');
    if (Number.isSafeInteger(mark) && known === tag) return { items: [], seen: mark, tag, same: true };
    const dir = await new sc.Directory(n.id).update(state, (p) => svc.bytes(`/directory/${p}`));
    const listed = dir.find(me);
    if (!listed) return { items: [], seen: Number.isSafeInteger(mark) ? mark : -1, tag }; // no private address: nothing came in yet (what is paid to it waits, above)
    const keys = await sc.openKeys({ owner: me, sign: (text) => account.signMessage({ message: text }), number: listed.number, twice: false, chainId: n.id });
    if (keys.pk !== listed.pk) return { items: [], seen: mark, tag }; // keys of another wallet registered this address
    const feed = await new sc.Feed(n.id).update(state, (p) => svc.bytes(`/page/${p}`));
    const w = await new sc.Wallet(keys).scan(feed);
    return { ...transferFinds(sc.historyOf(w, dir, { chainId: n.id }), { me, chainId: n.id, mark, format: sc.show, salt }), tag };
  }
  async function sealedMark(keyRaw, mk) {
    try { const box = (await L.get(SEALED))[SEALED]; return box ? ((await openWithKey(keyRaw, box))[mk] ?? null) : null; } catch { return null; } // another password: from now on
  }
  async function keepSealed(keyRaw, mk, seen) {
    let all = {};
    try { const box = (await L.get(SEALED))[SEALED]; if (box) all = await openWithKey(keyRaw, box); } catch { all = {}; }
    await L.set({ [SEALED]: await sealWithKey(keyRaw, { ...all, [mk]: seen }) });
  }

  return {
    look,
    async list(address) { const all = (await S.get(LIST))[LIST] || []; return address === undefined ? all : forAccount(all, address); },
    async read(where) { const list = markRead((await S.get(LIST))[LIST] || [], where); await S.set({ [LIST]: list }); await show(list); return where && where.account !== undefined ? forAccount(list, where.account) : list; },
    async clear() { await S.set({ [LIST]: [] }); await show([]); },
    settings,
    async set(next) { const now = { ...(await settings()), ...next }; await L.set({ [SETTINGS]: { watch: !!now.watch, desktop: !!now.desktop, mail: now.mail !== false } }); if (!now.watch) await this.clear(); return now; },
    show,
    // the mail of the wallet (mail-watch.js) puts its entries in the same list, with the same count and alerts
    add: put,
    saltOf,
    // the state of OysBio Mail (mail-sync.js, 0.10.22): the entries of letters deleted or in Trash leave the list, those of letters read are
    // marked read. -> the ids changed (their alerts of the computer go too)
    async settle({ drop = [], read = [] } = {}) {
      const was = (await S.get(LIST))[LIST] || [], gone = new Set(drop), seen = new Set(read), changed = [];
      const list = [];
      for (const i of was) {
        if (gone.has(i.id)) { changed.push(i.id); continue; }
        if (seen.has(i.id) && !i.read) { changed.push(i.id); list.push({ ...i, read: true }); continue; }
        list.push(i);
      }
      if (!changed.length) return [];
      await S.set({ [LIST]: list });
      await show(list);
      return changed;
    },
  };
}
