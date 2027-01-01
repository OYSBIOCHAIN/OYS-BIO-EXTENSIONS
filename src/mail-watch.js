// OysBio Mail in the wallet: the Email tab and the "New email" notification. The rules that need no key are in
// core/mail-inbox.js, the cryptography in core/mail-crypto.js (a copy of the reading half of
// mail-panel/server/shared/mail-crypto.mjs).
//   - Nothing is asked of email.oys.bio and nobody is told who reads: the wallet reads the public chain through the RPC of OysBio
//     Chain
//     (the one set in Settings), as anybody can, and opens with its own keys what is for the account.
//   - The mail keys are made here, at each look that has something to read, from the account's signature of the fixed mail key
//     text
//     (the same keys email.oys.bio makes), and are never kept. The wallet must be unlocked.
//   - Only accounts whose Email tab was opened once are read; until then this file asks nothing of the network for them. A look
//     that finds
//     nothing new costs one eth_call (lastSealed). The first look at an account reads back about 30 days, at most a few windows a
//     minute,
//     and announces nothing of what it finds there.
//   - What is kept per account (the newest 50 messages as plain text, what was read, how far the chain was read) is sealed with
//     the key of
//     the wallet's password, under a name that is not the address; it is gone with a reset, and a new password seals it again.
//   - What the RPC sees does not depend on which messages open. The walk reads every Sealed event of a window,
//     as any reader of that window does. The relay check then asks about every transaction of the window that holds a message
//     head, not
//     only the ones this account opens, at most TX_LOOK credits a look; what does not fit waits for the next look and is never
//     let through
//     unchecked. A message kept as "Checking the sender" is opened again from the events of a whole window, never from its own
//     transaction. OysBio Names go in one batch with names of other mailboxes mixed in: that lowers what the RPC learns, it does
//     not hide it.
import * as mc from './core/mail-crypto.js';
import * as mi from './core/mail-inbox.js';
import { markOf, idOf } from './core/inbox.js';

const DIR = 'mailDir'; // the public mail keys of other mailboxes seen on the chain (no secret, nothing of this wallet)
const STATE_RE = /^mail:[0-9a-f]{24}$/;
const keyOf = (me) => `mail:${markOf(mi.MAIL_NET, me)}`;
const WINDOWS = 8; // eth_getLogs per look at most
const MIN_SPAN = 250;
const NOBOX_EVERY = 10 * 60_000; // an account without a mailbox: a look every ten minutes, and whenever its Email tab opens
const NAME_TTL = 24 * 3600_000; // the own mailbox's name: asked again once a day
const HOLDER_TTL = 3600_000; // the holder of a sender's name: a name that moved is not confirmed for its old holder longer than this
const ISSUED_AHEAD = 86400; // seconds: a key record dated further ahead is not taken (0.10.27)
const NAME_CALLS = 10;
const DIR_MOST = 2000, DIR_PER = 4;
const RECHECK = 5;
// the relay check, in the credits of rpc.oys.bio: a transaction asked by hash costs 1, the receipts of a whole block 10
const TX_LOOK = 100; // credits of relay checks per look, newest block first; the blocks over it wait for the next look
const WHOLE_AT = 10; // a block with this many transactions to check is asked whole (eth_getBlockReceipts), for 10
const BATCH = 40, BATCH_COST = 50; // calls and credits per JSON-RPC batch (rpc.oys.bio takes 50 calls and 200 credits at once)
const TX_KEEP = 5000; // relay answers remembered (memory only), the oldest forgotten first
const NAME_COVER = 3; // names of other mailboxes asked with the ones wanted
const COST = { eth_call: 5, eth_getLogs: 10, eth_getBlockReceipts: WHOLE_AT };
const costOf = (method) => COST[method] || 1;
export const MAIL_WATCH_LIMITS = Object.freeze({ WINDOWS, TX_LOOK, WHOLE_AT, BATCH, BATCH_COST, NAME_CALLS, NAME_COVER });
const CHAIN_HEX = '0x110a5'; // 69797
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const hex = (n) => '0x' + n.toString(16);
const pick = (n) => crypto.getRandomValues(new Uint32Array(1))[0] % n;
const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = pick(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const addrOf = (r) => (/^0x[0-9a-fA-F]{64}$/.test(String(r)) ? '0x' + String(r).slice(26).toLowerCase() : null);
const isRelay = (x) => !!x && String(x.from || '').toLowerCase() === mi.MAIL_RELAY && String(x.to || '').toLowerCase() === mi.MAIL_CHAT;
const answerOf = (a) => (a && typeof a === 'object' && !a.error && 'result' in a ? { result: a.result } : { error: new Error(String((a && a.error && (a.error.message || a.error.code)) || 'no answer')) });
const bare = (x) => { const m = /<([^<>]+)>\s*$/.exec(String(x || '')); return (m ? m[1] : String(x || '')).trim().toLowerCase(); };
// a bundle around a public signing key alone: verifySigner reads only its E (the directory keeps E, not the 1,249-byte bundle)
const bundleOfE = (E) => '0x01' + '00'.repeat(32) + String(E).slice(2) + '00'.repeat(1184);
const nameCall = (name) => mi.SEL_ADDRESS_OF + (32).toString(16).padStart(64, '0') + name.length.toString(16).padStart(64, '0') + Array.from(name, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').padEnd(64, '0');

const fresh = (me) => ({ v: 1, me, first: true, sealedAt: null, fwd: null, back: null, box: null, boxIssued: 0, boxHeld: null, boxAt: 0, msgs: [], names: {}, err: null });

export function makeMailWatch({ L, S, current, rpcUrl, sealWithKey, openWithKey, activityTurn, watch }) {
  let gen = 0; // a reset makes every look that is under way write nothing
  let running = null;
  const lastLook = new Map(); // account -> time of its last look (memory only)
  const txOk = new Map(); // transaction -> posted by the mail relay to the chat contract (TX_KEEP at most, memory only)
  let chainChecked = '';
  let id = 0;

  async function post(body, what = 'rpc') {
    const r = await fetch(await rpcUrl(), { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', cache: 'no-store', body: JSON.stringify(body), signal: AbortSignal.timeout(25_000) });
    if (!r.ok) throw new Error(`${what}: ${r.status}`);
    return r.json();
  }
  async function rpc(method, params) {
    const j = await post({ jsonrpc: '2.0', id: ++id, method, params }, method);
    if (j.error) throw new Error(`${method}: ${j.error.message || j.error.code}`);
    return j.result;
  }
  // several calls as JSON-RPC batches of at most BATCH calls and BATCH_COST credits -> [{ result } | { error }] in the order asked.
  // An RPC that answers a batch with anything but a list is asked one call at a time. A request that fails (a refusal, a timeout)
  // ends the rest: every call not answered yet gets its error, and nothing more is sent.
  async function rpcMany(calls) {
    const out = [];
    try {
      for (let i = 0; i < calls.length;) {
        let n = 0, cost = 0;
        while (i + n < calls.length && n < BATCH) {
          const c = costOf(calls[i + n][0]);
          if (n && cost + c > BATCH_COST) break;
          cost += c; n++;
        }
        const part = calls.slice(i, i + n).map(([method, params]) => ({ jsonrpc: '2.0', id: ++id, method, params }));
        i += n;
        const j = n > 1 ? await post(part) : null;
        if (Array.isArray(j)) {
          const by = new Map(j.filter((a) => a && typeof a === 'object').map((a) => [a.id, a]));
          for (const c of part) out.push(answerOf(by.get(c.id)));
        } else for (const c of part) out.push(answerOf(await post(c, c.method)));
      }
    } catch (e) {
      while (out.length < calls.length) out.push({ error: e });
    }
    return out;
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
  const sealedIn = async (from, to) => (await logs(from, to) || []).map(mi.decodeSealed).filter(Boolean);

  // the relay check
  // A message counts only when the mail relay posted it to the chat contract (anybody can post to the contract). Every
  // transaction of the window that holds a message head is asked about, whether this account can open it or not, so what is asked
  // is the same for every reader of the window. A block with WHOLE_AT of them or more is asked whole. Newest block first, at most
  // TX_LOOK credits a look: the first block that does not fit, and every older one, waits for the next look. A transaction the
  // node does not find by hash (a node a block behind, or one without an index of old transactions) is asked again with its whole
  // block, from the WHOLE_AT credits the first round leaves; one the node does not know at all also waits. So the newest block of
  // a look is always asked, even when the memory of the answers is lost between looks (a service worker that restarts). Each
  // answer is remembered and not asked again.
  // -> the newest block whose transactions are not all checked, or null.
  function remember(tx, ok) {
    txOk.delete(tx);
    txOk.set(tx, ok);
    if (txOk.size > TX_KEEP) txOk.delete(txOk.keys().next().value);
  }
  async function relayCheck(ctx, list) {
    const blocks = new Map(); // block -> its transactions with a head; list is newest first, so is this
    for (const r of list) {
      if (mi.partKind(r) !== 'head') continue;
      if (!blocks.has(r.block)) blocks.set(r.block, new Set());
      blocks.get(r.block).add(r.tx);
    }
    const open = (b) => [...blocks.get(b)].filter((tx) => !txOk.has(tx));
    const ask = async (calls, what) => {
      if (!calls.length) return;
      let bad = null;
      (await rpcMany(calls)).forEach((a, i) => {
        const [b, tx] = what[i];
        if (a.error) { bad = bad || a.error; return; }
        if (tx) {
          if (a.result && String(a.result.hash || '').toLowerCase() === tx) remember(tx, isRelay(a.result));
          return;
        }
        if (!Array.isArray(a.result)) return;
        const want = new Set(open(b));
        for (const rc of a.result) {
          const h = String((rc && rc.transactionHash) || '').toLowerCase();
          if (want.has(h)) remember(h, isRelay(rc));
        }
      });
      if (bad) throw bad;
    };
    const calls = [], what = [];
    for (const b of blocks.keys()) {
      const txs = open(b);
      if (!txs.length) continue;
      const whole = txs.length >= WHOLE_AT, cost = whole ? WHOLE_AT : txs.length;
      if (ctx.units + cost > TX_LOOK - WHOLE_AT) break;
      ctx.units += cost;
      if (whole) { calls.push(['eth_getBlockReceipts', [hex(b)]]); what.push([b, null]); }
      else for (const tx of txs) { calls.push(['eth_getTransactionByHash', [tx]]); what.push([b, tx]); }
    }
    await ask(calls, what);
    const again = [], why = [];
    for (const b of new Set(what.filter(([, tx]) => tx).map(([b]) => b))) {
      if (!open(b).length) continue;
      if (ctx.units + WHOLE_AT > TX_LOOK) break;
      ctx.units += WHOLE_AT;
      again.push(['eth_getBlockReceipts', [hex(b)]]); why.push([b, null]);
    }
    await ask(again, why);
    for (const b of blocks.keys()) if (open(b).length) return b;
    return null;
  }

  // ---- OysBio Names ----
  // names -> their holders now, in one batch with up to NAME_COVER names of other mailboxes taken at random from the public directory,
  // in a random order. The RPC still sees each batch, and a name asked again a day later stands out against covers that change: this
  // lowers what it learns of whom the account writes with, it does not hide it. -> Map(name -> holder or null) of the names answered.
  async function namesNow(ctx, want) {
    const pool = [...new Set(Object.values(ctx.dir).flatMap((xs) => (Array.isArray(xs) ? xs.map((x) => x && x.n) : [])))]
      .filter((n) => typeof n === 'string' && mi.NAME_RE.test(n) && !want.includes(n));
    const names = [...want];
    while (names.length < want.length + NAME_COVER && pool.length) names.push(pool.splice(pick(pool.length), 1)[0]);
    shuffle(names);
    const res = await rpcMany(names.map((n) => ['eth_call', [{ to: mi.MAIL_NAMES, data: nameCall(n) }, 'latest']]));
    const out = new Map();
    names.forEach((n, i) => { if (want.includes(n) && !res[i].error) out.set(n, addrOf(res[i].result)); });
    return out;
  }
  // an OysBio Name -> its holder, kept an hour in the account's sealed state (undefined: not known)
  const held = (ctx, local) => { const c = ctx.state.names[local]; return c && Date.now() - c.at < HOLDER_TTL ? c.a : undefined; };
  // the names not known yet, asked together (NAME_CALLS a look at most)
  async function holders(ctx, locals) {
    const want = [...new Set(locals)].filter((l) => mi.NAME_RE.test(l) && held(ctx, l) === undefined).slice(0, Math.max(0, NAME_CALLS - ctx.calls));
    if (!want.length) return;
    ctx.calls += want.length;
    for (const [n, a] of await namesNow(ctx, want).catch(() => new Map())) ctx.state.names[n] = { a, at: Date.now() };
  }

  // ---- one window of the walk ----
  // recs: the events of [from, to]; step: walkStep of the whole window. Heads open only in transactions the relay posted. When the relay
  // check stops at block `cut`, only the blocks after it are read now and the walk goes on from `cut` at the next look.
  // -> null when not even the newest block could be checked (nothing of the window is read), else { step, opened, more }.
  async function readWindow(ctx, recs, from, to, step) {
    const cut = await relayCheck(ctx, step.list);
    if (cut !== null && cut >= to) return null;
    if (cut !== null) step = { ...mi.walkStep(recs, { from: cut + 1, to }), next: cut };
    const byTx = new Map();
    for (const r of step.list) { if (!byTx.has(r.tx)) byTx.set(r.tx, []); byTx.get(r.tx).push(r); }
    const opened = [];
    for (const r of step.list) {
      const kind = mi.partKind(r);
      if (kind === 'key') keyRecord(ctx, r);
      if (kind !== 'head' || txOk.get(r.tx) !== true) continue;
      const h = mc.headOf(r.data);
      const slot = h ? mc.matchHead(ctx.keys, h) : -1;
      if (slot < 0) continue;
      const parts = mi.partsOf(r, byTx.get(r.tx), h.P, (p0, p, i) => mc.continuationOk(p0, p, i));
      if (!parts) continue;
      const o = await mc.openMail(parts, ctx.keys, slot);
      if (o) opened.push({ r, o });
    }
    return { step, opened, more: cut !== null };
  }
  // a key record: mine names my mailbox; another's goes to the directory, to check the signatures of its mail
  function keyRecord(ctx, r) {
    const k = mc.readKeyRecord(r.data);
    if (!k || !k.valid || k.chainId !== mi.MAIL_NET) return;
    if (k.address === ctx.me) {
      if (k.bundleHash === ctx.keys.hash && k.issued >= ctx.state.boxIssued) { ctx.state.box = k.name; ctx.state.boxIssued = k.issued; }
      return;
    }
    if (!k.usable || k.issued > Date.now() / 1000 + ISSUED_AHEAD) return;
    const E = '0x' + k.bundle.slice(68, 132);
    const was = ctx.dir[k.address] || [];
    if (was.some((x) => x.E === E)) return;
    ctx.dir[k.address] = [...was, { E, n: k.name, i: k.issued, b: r.block }].sort((a, b) => b.i - a.i).slice(0, DIR_PER);
    ctx.dirChanged = true;
  }
  const sendersOf = (ctx, a) => (ctx.dir[a] || []).map((x) => x.E);

  // an opened message (readWindow opens only what the relay posted) -> the record kept, or null (not counted: a signature that does
  // not fit, a copy)
  async function keep(ctx, r, o, isNew) {
    const c = o.content;
    if (c.ch !== mi.MAIL_NET) return null;
    if (ctx.state.msgs.some((m) => m.id === c.id || m.k === r.key)) return null;
    let sig;
    if (o.kind === 2) {
      if (mc.verifySigner(o, { gatewayE: mi.GATEWAY_E }) !== 'gateway') return null;
      sig = 'gateway';
    } else if (c.f.a === ctx.me) {
      // my own copy, sealed with my key: it names my mailbox; kept only when I sent it to myself
      if (mc.verifySigner(o, { senderBundle: ctx.keys.bundle }) !== 'wallet') return null;
      const local = mi.oysLocal(c.f.m);
      if (local && !ctx.state.box) { await holders(ctx, [local]); if (held(ctx, local) === ctx.me) ctx.state.box = local; }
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
      const locals = [...c.t, ...c.c].slice(0, 6).map((x) => mi.oysLocal(bare(x))).filter(Boolean);
      await holders(ctx, locals);
      const mine = locals.find((local) => held(ctx, local) === ctx.me);
      if (mine) ctx.state.box = mine;
    }
    // what the recheck of a message still "Checking the sender" can open without the network in this look
    if (sig === 'pending' && ctx.pend.size < RECHECK) ctx.pend.set(r.key, o);
    const body = mi.bodyOf(c);
    const m = {
      k: r.key, id: c.id, b: r.block, d: c.d, out: o.kind === 2, fa: c.f.a, fm: mi.oneLine(c.f.m, 320), fn: c.f.n ? mi.oneLine(c.f.n, 200) : '',
      ...mi.receiversKept(c), s: mi.oneLine(c.s, 300), sig, nm: o.kind === 2 ? false : c.f.a === ctx.me ? true : null,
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

  // A message kept as "Checking the sender" once the history is read: checked with the keys found since. It opens from what this
  // look already holds, else from the Sealed events of a whole window around it, never from its own transaction or receipt.
  // The RPC then sees one more read of a window any reader may read: it learns that something in those blocks matters to this
  // account, not which of the messages in them. The window is the SPAN-aligned one that holds the message, or the newest window,
  // as a forward look reads it, while that one is not complete yet; half the span on a refusal, down to MIN_SPAN. One read serves
  // every message of the window in a look. Messages whose sender has published no key are marked without the network.
  async function recheck(ctx, m, target, wins) {
    const known = sendersOf(ctx, m.fa);
    if (!known.length) { m.sig = 'unverified'; return true; }
    let o = ctx.pend.get(m.k) || null;
    if (!o) {
      const recs = await around(m.b, target, wins);
      const head = recs.find((r) => r.key === m.k);
      const h = head && mc.headOf(head.data);
      const slot = h ? mc.matchHead(ctx.keys, h) : -1;
      const parts = slot >= 0 && mi.partsOf(head, recs.filter((x) => x.tx === head.tx), h.P, (p0, p, i) => mc.continuationOk(p0, p, i));
      o = parts ? await mc.openMail(parts, ctx.keys, slot) : null;
    }
    if (!o) return false; // the next look
    if (mc.verifySigner(o, { senderBundle: known.map(bundleOfE) }) === 'wallet') m.sig = 'wallet';
    else ctx.state.msgs = ctx.state.msgs.filter((x) => x !== m);
    return true;
  }
  async function around(b, target, wins) {
    for (let span = mi.SPAN; ; span = Math.max(MIN_SPAN, Math.floor(span / 2))) {
      let from = b - (b % span), to = from + span - 1;
      if (to > target) { to = target; from = Math.max(mi.MAIL_START, target - span + 1); }
      const w = `${from}:${to}`;
      if (wins.has(w)) return wins.get(w);
      try {
        const recs = await sealedIn(from, to);
        wins.set(w, recs);
        return recs;
      } catch (e) {
        if (span <= MIN_SPAN) throw e;
      }
    }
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
    const ctx = { me, state, keys: null, dir: {}, dirChanged: false, found: [], calls: 0, units: 0, pend: new Map() };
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
          const wins = new Map();
          let n = 0;
          for (const m of [...state.msgs]) if (m.sig === 'pending' && n++ < RECHECK) await recheck(ctx, m, target, wins).catch(() => {});
        }
        ctx.pend.clear();
        const ask = [];
        for (const m of state.msgs) {
          if (m.nm !== null) continue;
          const local = mi.oysLocal(m.fm);
          if (local) ask.push(local); else m.nm = false;
        }
        await holders(ctx, ask);
        for (const m of state.msgs) {
          if (m.nm !== null) continue;
          const a = held(ctx, mi.oysLocal(m.fm));
          if (a !== undefined) m.nm = a === m.fa;
        }
        if (state.box && Date.now() - state.boxAt > NAME_TTL) {
          const got = await namesNow(ctx, [state.box]).catch(() => new Map());
          if (got.has(state.box)) { state.boxHeld = got.get(state.box) === me; state.boxAt = Date.now(); }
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
        try { return { from, recs: await sealedIn(from, to) }; } catch (e) {
          if (span <= MIN_SPAN) throw e;
          span = Math.max(MIN_SPAN, Math.floor(span / 2));
          from = Math.max(from, to - span + 1);
        }
      }
    };
    // a window the relay check could not finish (TX_LOOK spent, or a transaction the node does not know yet) ends the walk of this look
    if (!st.fwd && target > st.sealedAt) st.fwd = { top: target, cursor: target, until: Math.max(st.sealedAt, target - mi.HORIZON), miss: 0 };
    while (st.fwd && budget > 0) {
      const f = st.fwd;
      const w = mi.windowOf(f.cursor, f.until + 1, span);
      const { from, recs } = await read(w.from, w.to);
      budget--;
      const step = mi.walkStep(recs, { from, to: w.to });
      // the node that answered may not hold the newest event yet: the next look reads it again (five times at most)
      if (f.cursor === f.top && !step.top && f.miss < 5) { f.miss++; break; }
      const res = await readWindow(ctx, recs, from, w.to, step);
      if (!res) { budget = 0; break; }
      for (const { r, o } of res.opened) await keep(ctx, r, o, true);
      f.cursor = res.step.next;
      if (f.cursor <= f.until) {
        st.sealedAt = f.top;
        st.fwd = target > st.sealedAt ? { top: target, cursor: target, until: st.sealedAt, miss: 0 } : null;
      }
      if (res.more) budget = 0;
    }
    const b = st.back;
    while (!b.done && budget > 0) {
      const w = mi.windowOf(b.cursor, b.floor, span);
      const { from, recs } = await read(w.from, w.to);
      budget--;
      const res = await readWindow(ctx, recs, from, w.to, mi.walkStep(recs, { from, to: w.to }));
      if (!res) break;
      for (const { r, o } of res.opened) await keep(ctx, r, o, false);
      b.cursor = res.step.next;
      if (b.cursor < b.floor || b.cursor <= 0 || (st.box && st.msgs.length >= mi.KEEP)) b.done = true;
      if (res.more) break;
    }
  }
  // The directory when it is full: the records posted last stay (the block of the chain, not the date a record gives itself), and the
  // senders of every letter this wallet keeps, of all its accounts, always stay. The states are opened for it here, so that the
  // directory itself, which is not sealed, never says whose mail is kept.
  async function dirKept(ctx, keyRaw) {
    const all = Object.entries(ctx.dir);
    if (all.length <= DIR_MOST) return ctx.dir;
    const wrote = new Set(ctx.state.msgs.map((m) => m.fa));
    for (const [k, v] of Object.entries(await L.get(null))) {
      if (!STATE_RE.test(k)) continue;
      try { for (const m of (await openWithKey(keyRaw, v)).msgs || []) wrote.add(m.fa); } catch { /* not of this password */ }
    }
    const seen = (xs) => Math.max(...xs.map((x) => x.b || 0));
    return Object.fromEntries(all.sort((a, b) => wrote.has(b[0]) - wrote.has(a[0]) || seen(b[1]) - seen(a[1])).slice(0, DIR_MOST));
  }
  // what a look found, written in one go: only when nothing was erased meanwhile and the password is the same; read marks made meanwhile stay
  async function commit(g, keyRaw, me, ctx, before, first = false) {
    const k = keyOf(me), state = ctx.state;
    // the entries of the notifications: no sender, no subject (core/mail-inbox.js mailItems); ids under the device's salt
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
        await L.set({ [DIR]: await dirKept(ctx, keyRaw) });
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
        if (!STATE_RE.test(k)) continue;
        try { out[k] = await sealWithKey(newKey, await openWithKey(oldKey, v)); } catch { /* left as it is */ }
      }
      return out;
    },
    // a reset: every look under way writes nothing, nothing is remembered
    forget() { gen++; lastLook.clear(); txOk.clear(); chainChecked = ''; },
  };
}
