// OysBio Mail in the wallet (0.10.21): the Email tab and the "New email" notification. The rules that need no key are in core/mail-inbox.js,
// the cryptography in core/mail-crypto.js (a copy of the reading half of the OysBio Mail server copy of mail-crypto.mjs).
//   - Nothing is asked of email.oys.bio and nobody is told who reads: the wallet reads the public chain through the RPC of OysBio Chain
//     (the one set in Settings), as anybody can, and opens with its own keys what is for the account.
//   - The mail keys are made here, at each look that has something to read, from the account's signature of the fixed mail key text
//     (the same keys email.oys.bio makes), and are never kept. The wallet must be unlocked.
//   - Only accounts whose Email tab was opened once are read; until then this file asks nothing of the network for them. A look that finds
//     nothing new costs one eth_call (lastSealed). The first look at an account reads back about 30 days, at most a few windows a minute,
//     and announces nothing of what it finds there.
//   - What is kept per account (the newest 50 messages as plain text, what was read, how far the chain was read) is sealed with the key of
//     the wallet's password, under a name that is not the address; it is gone with a reset, and a new password seals it again.
import * as mc from './core/mail-crypto.js';
import * as mi from './core/mail-inbox.js';
import { markOf, idOf } from './core/inbox.js';

const DIR = 'mailDir'; // the public mail keys of other mailboxes seen on the chain (no secret, nothing of this wallet)
const keyOf = (me) => `mail:${markOf(mi.MAIL_NET, me)}`;
const WINDOWS = 8; // eth_getLogs per look at most
const MIN_SPAN = 250;
const NOBOX_EVERY = 10 * 60_000; // an account without a mailbox: a look every ten minutes, and whenever its Email tab opens
const NAME_TTL = 24 * 3600_000;
const NAME_CALLS = 10;
const DIR_MOST = 2000, DIR_PER = 4;
const RECHECK = 5;
const CHAIN_HEX = '0x110a5'; // 69797
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const hex = (n) => '0x' + n.toString(16);
const bare = (x) => { const m = /<([^<>]+)>\s*$/.exec(String(x || '')); return (m ? m[1] : String(x || '')).trim().toLowerCase(); };
// a bundle around a public signing key alone: verifySigner reads only its E (the directory keeps E, not the 1,249-byte bundle)
const bundleOfE = (E) => '0x01' + '00'.repeat(32) + String(E).slice(2) + '00'.repeat(1184);
const nameCall = (name) => mi.SEL_ADDRESS_OF + (32).toString(16).padStart(64, '0') + name.length.toString(16).padStart(64, '0') + Array.from(name, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0');

const fresh = (me) => ({ v: 1, me, first: true, sealedAt: null, fwd: null, back: null, box: null, boxIssued: 0, boxHeld: null, boxAt: 0, msgs: [], names: {}, err: null });

export function makeMailWatch({ L, S, current, rpcUrl, sealWithKey, openWithKey, activityTurn, watch }) {
  let gen = 0; // a reset makes every look that is under way write nothing
  let running = null;
  const lastLook = new Map(); // account -> time of its last look (memory only)
  const txOk = new Map(); // transaction -> posted by the mail relay to the chat contract
  let chainChecked = '';
  let id = 0;

  async function rpc(method, params) {
    const r = await fetch(await rpcUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', cache: 'no-store', body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(25_000) });
    if (!r.ok) throw new Error(`${method}: ${r.status}`);
    const j = await r.json();
    if (j.error) throw new Error(`${method}: ${j.error.message || j.error.code}`);
    return j.result;
  }
  async function lastSealed() {
    const n = parseInt(await rpc('eth_call', [{ to: mi.MAIL_CHAT, data: mi.SEL_LAST_SEALED }, 'latest']), 16);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('lastSealed');
    return n;
  }
  async function onMainnet() {
    const url = await rpcUrl();
    if (chainChecked === url) return true;
    const ok = String(await rpc('eth_chainId', [])).toLowerCase() === CHAIN_HEX;
    if (ok) chainChecked = url;
    return ok;
  }
  const logs = (from, to) => rpc('eth_getLogs', [{ address: mi.MAIL_CHAT, topics: [mi.SEALED_TOPIC], fromBlock: hex(from), toBlock: hex(to) }]);
  async function addressOf(name) {
    const r = String(await rpc('eth_call', [{ to: mi.MAIL_NAMES, data: nameCall(name) }, 'latest']));
    return /^0x[0-9a-fA-F]{64}$/.test(r) ? '0x' + r.slice(26).toLowerCase() : null;
  }
  // a message counts only when the mail relay posted it to the chat contract (anybody can post to the contract)
  async function byRelay(tx) {
    if (txOk.has(tx)) return txOk.get(tx);
    const t = await rpc('eth_getTransactionByHash', [tx]);
    const ok = !!t && String(t.from || '').toLowerCase() === mi.MAIL_RELAY && String(t.to || '').toLowerCase() === mi.MAIL_CHAT;
    if (txOk.size > 500) txOk.clear();
    txOk.set(tx, ok);
    return ok;
  }
  // an OysBio Name -> its holder now, kept a day in the account's sealed state
  async function holder(ctx, local) {
    const c = ctx.state.names[local];
    if (c && Date.now() - c.at < NAME_TTL) return c.a;
    if (ctx.calls >= NAME_CALLS) return undefined;
    ctx.calls++;
    const a = await addressOf(local).catch(() => undefined);
    if (a !== undefined) ctx.state.names[local] = { a, at: Date.now() };
    return a;
  }

  // ---- one window of the walk ----
  async function readWindow(ctx, from, to) {
    const recs = (await logs(from, to) || []).map(mi.decodeSealed).filter(Boolean);
    const step = mi.walkStep(recs, { from, to });
    const byTx = new Map();
    for (const r of step.list) { if (!byTx.has(r.tx)) byTx.set(r.tx, []); byTx.get(r.tx).push(r); }
    const opened = [];
    for (const r of step.list) {
      const kind = mi.partKind(r);
      if (kind === 'key') keyRecord(ctx, r);
      if (kind !== 'head') continue;
      const h = mc.headOf(r.data);
      const slot = h ? mc.matchHead(ctx.keys, h) : -1;
      if (slot < 0) continue;
      const parts = mi.partsOf(r, byTx.get(r.tx), h.P, (p0, p, i) => mc.continuationOk(p0, p, i));
      if (!parts) continue;
      const o = await mc.openMail(parts, ctx.keys, slot);
      if (o) opened.push({ r, o });
    }
    return { step, opened };
  }
  // a key record: mine names my mailbox; another's goes to the directory, to check the signatures of its mail
  function keyRecord(ctx, r) {
    const k = mc.readKeyRecord(r.data);
    if (!k || !k.valid || k.chainId !== mi.MAIL_NET) return;
    if (k.address === ctx.me) {
      if (k.bundleHash === ctx.keys.hash && k.issued >= ctx.state.boxIssued) { ctx.state.box = k.name; ctx.state.boxIssued = k.issued; }
      return;
    }
    if (!k.usable) return;
    const E = '0x' + k.bundle.slice(68, 132);
    const was = ctx.dir[k.address] || [];
    if (was.some((x) => x.E === E)) return;
    ctx.dir[k.address] = [...was, { E, n: k.name, i: k.issued }].sort((a, b) => b.i - a.i).slice(0, DIR_PER);
    ctx.dirChanged = true;
  }
  const sendersOf = (ctx, a) => (ctx.dir[a] || []).map((x) => x.E);

  // an opened message -> the record kept, or null (not counted: not from the relay, a signature that does not fit, a copy)
  async function keep(ctx, r, o, isNew) {
    const c = o.content;
    if (c.ch !== mi.MAIL_NET) return null;
    if (ctx.state.msgs.some((m) => m.id === c.id || m.k === r.key)) return null;
    if (!(await byRelay(r.tx))) return null;
    let sig;
    if (o.kind === 2) {
      if (mc.verifySigner(o, { gatewayE: mi.GATEWAY_E }) !== 'gateway') return null;
      sig = 'gateway';
    } else if (c.f.a === ctx.me) {
      // my own copy, sealed with my key: it names my mailbox; kept only when I sent it to myself
      if (mc.verifySigner(o, { senderBundle: ctx.keys.bundle }) !== 'wallet') return null;
      const local = mi.oysLocal(c.f.m);
      if (local && !ctx.state.box && (await holder(ctx, local)) === ctx.me) ctx.state.box = local;
      const box = ctx.state.box;
      if (!box || ![...c.t, ...c.c].some((x) => bare(x) === `${box}@oys.bio`)) return null;
      sig = 'wallet';
    } else {
      const known = sendersOf(ctx, c.f.a);
      if (known.length) {
        if (mc.verifySigner(o, { senderBundle: known.map(bundleOfE) }) !== 'wallet') return null;
        sig = 'wallet';
      } else sig = ctx.state.back && ctx.state.back.done ? 'unverified' : 'pending';
    }
    // a mailbox made before the first look read back (its key record is older): the name this mail was written to, if the account holds it
    if (!ctx.state.box && c.f.a !== ctx.me) {
      for (const x of [...c.t, ...c.c].slice(0, 6)) {
        const local = mi.oysLocal(bare(x));
        if (local && (await holder(ctx, local)) === ctx.me) { ctx.state.box = local; break; }
      }
    }
    const body = mi.bodyOf(c);
    const m = {
      k: r.key, id: c.id, b: r.block, d: c.d, out: o.kind === 2, fa: c.f.a, fm: mi.oneLine(c.f.m, 320), fn: c.f.n ? mi.oneLine(c.f.n, 200) : '',
      s: mi.oneLine(c.s, 300), sig, nm: o.kind === 2 ? false : c.f.a === ctx.me ? true : null,
      auth: c.x ? { spf: c.x.spf, dkim: c.x.dkim, dmarc: c.x.dmarc } : null,
      text: body.text, more: body.more, from: body.from,
      att: c.a.filter((a) => !a.inl).slice(0, 20).map((a) => ({ n: mi.oneLine(a.n, 120), sz: a.sz })), pics: c.a.filter((a) => a.inl).length,
      dr: (c.dr || []).slice(0, 20).map((d) => ({ n: mi.oneLine(d.n, 120), sz: d.s, r: d.r })),
      read: !isNew,
    };
    ctx.state.msgs = [...ctx.state.msgs, m].sort((a, b) => b.b - a.b || (b.k > a.k ? 1 : -1)).slice(0, mi.KEEP);
    if (isNew && ctx.state.msgs.includes(m)) ctx.found.push(m);
    return m;
  }

  // a message kept as "Checking the sender" once the first look is done: opened again from its transaction, checked with the keys found
  async function recheck(ctx, m) {
    const known = sendersOf(ctx, m.fa);
    if (!known.length) { m.sig = 'unverified'; return true; }
    const rc = await rpc('eth_getTransactionReceipt', [m.k.split(':')[0]]);
    const recs = ((rc && rc.logs) || []).map(mi.decodeSealed).filter(Boolean);
    const head = recs.find((r) => r.key === m.k);
    const h = head && mc.headOf(head.data);
    const parts = h && mi.partsOf(head, recs, h.P, (p0, p, i) => mc.continuationOk(p0, p, i));
    const o = parts && (await mc.openMail(parts, ctx.keys, mc.matchHead(ctx.keys, h)));
    if (!o) return false; // the next look
    if (mc.verifySigner(o, { senderBundle: known.map(bundleOfE) }) === 'wallet') m.sig = 'wallet';
    else ctx.state.msgs = ctx.state.msgs.filter((x) => x !== m);
    return true;
  }

  // ---- a look ----
  function look(opts = {}) {
    if (!running) running = lookOnce(opts).finally(() => { running = null; });
    return running;
  }
  async function lookOnce({ manual = false } = {}) {
    if (!manual) {
      const set = await watch.settings();
      if (!set.watch || set.mail === false) return;
    }
    const { s, account, address } = await current();
    if (!account || !s.keyRaw) return;
    const me = address.toLowerCase(), k = keyOf(me), g = gen;
    const stored = (await L.get(k))[k];
    if (!stored) return; // the Email tab of this account was never opened
    let state = null;
    try { state = await openWithKey(s.keyRaw, stored); } catch { state = null; }
    if (!state || state.v !== 1 || state.me !== me) state = fresh(me);
    if (!manual && state.back && state.back.done && !state.box && Date.now() - (lastLook.get(me) || 0) < NOBOX_EVERY) return;
    lastLook.set(me, Date.now());
    const before = JSON.stringify(state);
    const first = state.first;
    const ctx = { me, state, keys: null, dir: {}, dirChanged: false, found: [], calls: 0 };
    try {
      const target = await lastSealed();
      const work = first || state.fwd || target > state.sealedAt || !state.back.done || state.msgs.some((m) => m.sig === 'pending' || m.nm === null)
        || (state.box && Date.now() - state.boxAt > NAME_TTL);
      if (work) {
        if (!(await onMainnet())) { state.err = 'chain'; return await commit(g, s.keyRaw, me, ctx, before); }
        try { ctx.keys = mc.keysFrom(await account.signMessage({ message: mc.mailKeyText(me) }), me); } catch { state.err = 'keys'; return await commit(g, s.keyRaw, me, ctx, before); }
        ctx.dir = (await L.get(DIR))[DIR] || {};
        if (first) {
          state.sealedAt = target;
          state.back = { top: target, cursor: target, floor: Math.max(mi.MAIL_START, target - mi.HORIZON), done: target < mi.MAIL_START };
          state.first = false;
        }
        await walk(ctx, target);
        if (state.back.done) {
          let n = 0;
          for (const m of [...state.msgs]) if (m.sig === 'pending' && n++ < RECHECK) await recheck(ctx, m).catch(() => {});
        }
        for (const m of state.msgs) {
          if (m.nm !== null) continue;
          const local = mi.oysLocal(m.fm);
          if (!local) { m.nm = false; continue; }
          const a = await holder(ctx, local);
          if (a !== undefined) m.nm = a === m.fa;
        }
        if (state.box && Date.now() - state.boxAt > NAME_TTL) {
          const a = await addressOf(state.box).catch(() => undefined);
          if (a !== undefined) { state.boxHeld = a === me; state.boxAt = Date.now(); }
        }
      }
      state.err = null;
    } catch {
      state.err = 'network';
    }
    ctx.keys = null;
    return commit(g, s.keyRaw, me, ctx, before, first);
  }
  // the walk back: first what is new since the last look (newest first, back to what was read), then the history of the first look
  async function walk(ctx, target) {
    const st = ctx.state;
    let budget = WINDOWS, span = mi.SPAN;
    // a window the RPC refuses (too many events, a timeout): the same top, half the span, down to MIN_SPAN
    const read = async (from, to) => {
      for (;;) {
        try { return await readWindow(ctx, from, to); } catch (e) {
          if (span <= MIN_SPAN) throw e;
          span = Math.max(MIN_SPAN, Math.floor(span / 2));
          from = Math.max(from, to - span + 1);
        }
      }
    };
    if (!st.fwd && target > st.sealedAt) st.fwd = { top: target, cursor: target, until: Math.max(st.sealedAt, target - mi.HORIZON), miss: 0 };
    while (st.fwd && budget > 0) {
      const f = st.fwd;
      const w = mi.windowOf(f.cursor, f.until + 1, span);
      const res = await read(w.from, w.to);
      budget--;
      // the node that answered may not hold the newest event yet: the next look reads it again (five times at most)
      if (f.cursor === f.top && !res.step.top && f.miss < 5) { f.miss++; break; }
      for (const { r, o } of res.opened) await keep(ctx, r, o, true);
      f.cursor = res.step.next;
      if (f.cursor <= f.until) {
        st.sealedAt = f.top;
        st.fwd = target > st.sealedAt ? { top: target, cursor: target, until: st.sealedAt, miss: 0 } : null;
      }
    }
    const b = st.back;
    while (!b.done && budget > 0) {
      const w = mi.windowOf(b.cursor, b.floor, span);
      const res = await read(w.from, w.to);
      budget--;
      for (const { r, o } of res.opened) await keep(ctx, r, o, false);
      b.cursor = res.step.next;
      if (b.cursor < b.floor || b.cursor <= 0 || (st.box && st.msgs.length >= mi.KEEP)) b.done = true;
    }
  }
  // what a look found, written in one go: only when nothing was erased meanwhile and the password is the same; read marks made meanwhile stay
  async function commit(g, keyRaw, me, ctx, before, first = false) {
    const k = keyOf(me), state = ctx.state;
    // the entries of the notifications: no sender, no subject (core/mail-inbox.js mailItems); ids under the device's salt (OYS-820)
    const salt = !first && ctx.found.length ? await watch.saltOf() : null;
    const named = salt ? mi.mailItems(ctx.found, { first, me, box: state.box, idOf: (c, kind, key) => idOf(salt, c, kind, key) }) : [];
    return activityTurn(async () => {
      if (g !== gen || (await S.get('keyRaw')).keyRaw !== keyRaw) return;
      const now = (await L.get(k))[k];
      if (!now) return; // erased meanwhile
      try {
        const latest = await openWithKey(keyRaw, now);
        const read = new Set((latest.msgs || []).filter((m) => m.read).map((m) => m.k));
        for (const m of state.msgs) if (read.has(m.k)) m.read = true;
      } catch { /* another password: what this look found stays */ }
      if (JSON.stringify(state) !== before) await L.set({ [k]: await sealWithKey(keyRaw, state) });
      if (ctx.dirChanged) {
        const all = Object.entries(ctx.dir);
        await L.set({ [DIR]: Object.fromEntries(all.length > DIR_MOST ? all.sort((a, b) => b[1][0].i - a[1][0].i).slice(0, DIR_MOST) : all) });
      }
      if (named.length) {
        const set = await watch.settings();
        if (set.watch && set.mail !== false) await watch.add(named);
      }
    });
  }

  // ---- what the popup asks ----
  async function stateOf(start = false) {
    const { s, account, address } = await current();
    if (!account || !s.keyRaw) return { locked: true };
    const me = address.toLowerCase(), k = keyOf(me);
    let stored = (await L.get(k))[k];
    if (!stored && start) {
      await activityTurn(async () => { if (!(await L.get(k))[k]) await L.set({ [k]: await sealWithKey(s.keyRaw, fresh(me)) }); });
      stored = (await L.get(k))[k];
    }
    if (!stored) return { off: true, me };
    let state = null;
    try { state = await openWithKey(s.keyRaw, stored); } catch { state = null; }
    return { me, k, keyRaw: s.keyRaw, state: state && state.v === 1 && state.me === me ? state : fresh(me) };
  }
  const summary = (st) => ({
    on: true, box: st.box, boxHeld: st.boxHeld, err: st.err, first: st.first, scanning: !!running,
    history: st.back ? { done: !!st.back.done, pct: st.back.done ? 100 : Math.max(0, Math.min(99, Math.round(((st.back.top - st.back.cursor) / Math.max(1, st.back.top - st.back.floor)) * 100))) } : { done: false, pct: 0 },
    unread: mi.unreadMail(st.msgs),
    list: st.msgs.map((m) => ({ k: m.k, d: m.d, out: m.out, fa: m.fa, fm: m.fm, fn: m.fn, s: m.s, sig: m.sig, nm: m.nm, auth: m.auth, read: !!m.read, att: m.att.length })),
  });

  return {
    look,
    // the Email tab: its state, and a look now (start: the tab was opened, so this account is read from now on)
    async list({ start = false, refresh = false } = {}) {
      const r = await stateOf(start);
      if (r.locked) return { locked: true };
      if (r.off) return { off: true };
      if (refresh) look({ manual: true }).catch(() => {});
      return { ...summary(r.state), scanning: !!running };
    },
    // one message, whole, marked read
    async open({ key }) {
      const r = await stateOf(false);
      if (r.locked) return { locked: true };
      if (r.off) throw new Error('This message is no longer here.');
      const g = gen;
      const m = r.state.msgs.find((x) => x.k === key);
      if (!m) throw new Error('This message is no longer here.');
      if (!m.read) {
        await activityTurn(async () => {
          if (g !== gen || (await S.get('keyRaw')).keyRaw !== r.keyRaw) return;
          const now = (await L.get(r.k))[r.k];
          if (!now) return;
          let st;
          try { st = await openWithKey(r.keyRaw, now); } catch { return; }
          const x = (st.msgs || []).find((y) => y.k === key);
          if (!x || x.read) return;
          x.read = true;
          await L.set({ [r.k]: await sealWithKey(r.keyRaw, st) });
        });
      }
      return { message: { ...m, read: true }, box: r.state.box };
    },
    // the account's own mail key, to check the key a mailbox statement names (core/mail-guard.js)
    async ownHash(account, address) {
      return mc.keysFrom(await account.signMessage({ message: mc.mailKeyText(address.toLowerCase()) }), address.toLowerCase()).hash;
    },
    // a new password: every account's state sealed again under the new key, as entries for the one write of changePassword (background.js).
    // A state that does not open is left as it is (it then reads as a first look). No network, no signature.
    async resealed(oldKey, newKey) {
      const out = {};
      for (const [k, v] of Object.entries(await L.get(null))) {
        if (!/^mail:[0-9a-f]{24}$/.test(k)) continue;
        try { out[k] = await sealWithKey(newKey, await openWithKey(oldKey, v)); } catch { /* left as it is */ }
      }
      return out;
    },
    // a reset: every look under way writes nothing, nothing is remembered
    forget() { gen++; lastLook.clear(); txOk.clear(); chainChecked = ''; },
  };
}
