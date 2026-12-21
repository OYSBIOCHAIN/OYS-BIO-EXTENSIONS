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
import { chatFinds, transferFinds, waitingFind, addItems, badgeText, markRead, alertOf, markOf } from './core/inbox.js';

const LIST = 'inbox', MARKS = 'inboxMarks', SEALED = 'inboxSealed', WATCH = 'inboxWatch', SETTINGS = 'alerts';
const PRIVATE_EVERY = 2 * 60_000;
const read = async (base, path) => {
  const r = await fetch(base + path, { credentials: 'omit', cache: 'no-store' });
  if (!r.ok) throw new Error(`${path.split('?')[0]}: ${r.status}`);
  return r.json();
};

export function makeWatch({ L, S, current, local, sealWithKey, openWithKey, notify = null }) {
  const settings = async () => ({ watch: true, desktop: false, ...((await L.get(SETTINGS))[SETTINGS] || {}) });
  async function show(list) {
    try {
      await chrome.action.setBadgeText({ text: badgeText(list) });
      await chrome.action.setBadgeBackgroundColor({ color: '#B6F36A' });
      if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#062320' });
    } catch { /* a browser without a badge */ }
  }
  async function put(fresh) {
    if (!fresh.length) return;
    const list = addItems((await S.get(LIST))[LIST] || [], fresh);
    await S.set({ [LIST]: list });
    await show(list);
    if ((await settings()).desktop && notify) for (const i of fresh.slice(0, 3)) notify(i.id, alertOf(i));
  }

  // one network: the one the wallet is on when it is OysBio's, else OysBio Chain
  async function look() {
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
    const found = [];
    // messages the chain addresses to me
    try {
      const r = await read(base, `/chat/messages?addr=${me}&dir=in`);
      const f = chatFinds(r.messages || [], { me, chainId: n.id, mark: mine.chat ?? null, open: (m) => { const p = cc.readPublic(m.data); return { from: String(m.from).toLowerCase(), public: !!p, text: p ? p.m : '' }; } });
      found.push(...f.items);
      mine.chat = f.seen;
    } catch { /* the next minute */ }
    const due = Date.now() - (mine.privAt || 0) > PRIVATE_EVERY - 5_000;
    // what waits for me in the vault
    if (due) {
      try {
        const w = await read(`${base}/shielded`, `/waiting/${me}`).catch((e) => (/: 404$/.test(e.message) ? { amount: '0' } : Promise.reject(e)));
        const f = waitingFind(w.amount, { me, chainId: n.id, mark: mine.waiting ?? null, format: sc.show });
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
            const r = await read(base, '/chat/sealed');
            const opened = new Map();
            if (mine.sealed !== undefined) for (const m of r.messages || []) if (Number(m.block) > mine.sealed) opened.set(m, await openSealed(base, m, me, keys));
            const f = chatFinds(r.messages || [], { me, chainId: n.id, mark: mine.sealed ?? null, kind: 'sealed', open: (m) => opened.get(m) || null });
            found.push(...f.items);
            mine.sealed = f.seen;
          }
        } else if (!k.key && mine.sealed === undefined) mine.sealed = 0; // no key yet: nothing can be locked for me, so all that opens later is new
      } catch { /* the next minute */ }
      // private transfers to my private address
      if (due && s.keyRaw) {
        try {
          const f = await transfers(n, base, account, me, await sealedMark(s.keyRaw, mk));
          found.push(...f.items);
          await keepSealed(s.keyRaw, mk, f.seen);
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
    let check = 'unsigned';
    try {
      const k = await read(base, `/chat/key?addr=${String(o.body.f).toLowerCase()}&all=1`);
      check = cc.checkFrom(o, { onChain: null, me, senderKeys: (k.keys || []).map((x) => ({ key: x.key, block: Number(x.block) })), block: Number(m.block), chain: null });
    } catch { /* unknown writer */ }
    if (check === 'not-mine') return null;
    return { from: check === 'ok' ? String(o.body.f).toLowerCase() : null, public: false, text: '' };
  }

  // the private balance of version 2: the signed state, the list of private addresses, the pages, my notes. -> { items, seen }
  async function transfers(n, base, account, me, mark) {
    sc.useChain(n.id);
    const svc = sc.service(`${base}/shielded`);
    const info = await svc.get('/info');
    if (!info.open || !info.final || info.chainId !== n.id) return { items: [], seen: mark };
    const state = sc.checkStatement(await svc.get('/statement'), { chainId: n.id });
    const dir = await new sc.Directory(n.id).update(state, (p) => svc.bytes(`/directory/${p}`));
    const listed = dir.find(me);
    if (!listed) return { items: [], seen: Number.isSafeInteger(mark) ? mark : -1 }; // no private address: nothing came in yet (what is paid to it waits, above)
    const keys = await sc.openKeys({ owner: me, sign: (text) => account.signMessage({ message: text }), number: listed.number, twice: false, chainId: n.id });
    if (keys.pk !== listed.pk) return { items: [], seen: mark }; // keys of another wallet registered this address
    const feed = await new sc.Feed(n.id).update(state, (p) => svc.bytes(`/page/${p}`));
    const w = await new sc.Wallet(keys).scan(feed);
    return transferFinds(sc.historyOf(w, dir, { chainId: n.id }), { me, chainId: n.id, mark, format: sc.show });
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
    async list() { return (await S.get(LIST))[LIST] || []; },
    async read(where) { const list = markRead((await S.get(LIST))[LIST] || [], where); await S.set({ [LIST]: list }); await show(list); return list; },
    async clear() { await S.set({ [LIST]: [] }); await show([]); },
    settings,
    async set(next) { const now = { ...(await settings()), ...next }; await L.set({ [SETTINGS]: { watch: !!now.watch, desktop: !!now.desktop } }); if (!now.watch) await this.clear(); return now; },
    show,
  };
}
