// OysBio Mail state in the wallet: what a letter of the Email tab became in OysBio Mail (read, starred, in Trash, deleted), and
// what the user changes in the wallet, sent back. The rules are in core/mail-sync.js; the letters themselves still come from the
// chain only (mail-watch.js), and nothing of a letter is sent.
//   - The one host asked is email.oys.bio: POST /api/wallet-state/query and /api/wallet-state/update, with no cookie (credentials
//     omitted), nothing cached, no referrer. A request carries the account's address, the time, a random nonce, the ids of
//     letters
//     for an update, and the account's signature of a text bound to email.oys.bio (core/mail-sync.js stateText); the answer is
//     the
//     state of the account's letters. The signature is made here with the unlocked account's own key, with no window.
//   - Only for the selected account whose Email tab was opened once, only when "Sync with OysBio Mail" is on (Settings,
//     Notifications),
//     only while the mail watch runs (the alarm of every minute) or the Email tab is on view: a query at most once a minute;
//     changes
//     a few seconds after the last click. Errors are silent: the wallet waits longer each time and the chain's list stays as it
//     is.
//   - Kept per account, sealed with the key of the wallet's password under a name that is not the address: the last state the
//     server
//     gave for the letters of the tab, and the changes not sent yet. It is gone with a reset; a new password seals it again.
import * as ms from './core/mail-sync.js';
import { MAIL_NET } from './core/mail-inbox.js';
import { markOf, idOf } from './core/inbox.js';

const SETTING = 'mailSync'; // { on: false } when the user turned the sync off; on by default
const KEY_RE = /^mailsync:[0-9a-f]{24}$/;
const keyOf = (me) => `mailsync:${markOf(MAIL_NET, me)}`;
const QUERY_EVERY = 55_000; // about once a minute (the alarm drifts a few seconds)
const PUSH_AFTER = 2000; // a change goes this long after the last click: an Undo before it sends nothing
const BATCHES = 8; // updates in one run at most; the rest at the next
const TIMEOUT = 20_000;
export const MAIL_SYNC_LIMITS = Object.freeze({ QUERY_EVERY, PUSH_AFTER, BATCHES, TIMEOUT });

const fresh = (me) => ({ v: 1, me, at: 0, srv: {}, loc: {}, fails: 0, retryAt: 0, nobox: 0, skew: 0 });

export function makeMailSync({ L, S, current, mailRows, sealWithKey, openWithKey, activityTurn, watch, clearAlert = () => {}, fetchFn = (url, init) => fetch(url, init), now = () => Date.now() }) {
  let gen = 0; // a reset makes every run under way write nothing
  let running = null, rerun = null, timer = null;

  const isOn = async () => ((await L.get(SETTING))[SETTING] || {}).on !== false;
  async function who() {
    const { s, account, address } = await current();
    if (!account || !s.keyRaw) return null;
    return { account, keyRaw: s.keyRaw, me: address.toLowerCase(), skew: 0 };
  }
  async function stateOf(keyRaw, me) {
    const k = keyOf(me), stored = (await L.get(k))[k];
    if (!stored) return fresh(me);
    try {
      const st = await openWithKey(keyRaw, stored);
      if (st && st.v === 1 && st.me === me) return { ...fresh(me), ...st };
    } catch { /* another password: a fresh state */ }
    return fresh(me);
  }
  // one change of the state, in the wallet's activity turn (where the mail looks and a new password write too): read, changed, written.
  // Nothing when the wallet was reset, locked or got a new password since `keyRaw` was read. -> the new state, or null
  function change(g, keyRaw, me, fn) {
    return activityTurn(async () => {
      if (g !== gen || (await S.get('keyRaw')).keyRaw !== keyRaw) return null;
      const next = fn(await stateOf(keyRaw, me));
      if (!next) return null;
      await L.set({ [keyOf(me)]: await sealWithKey(keyRaw, next) });
      return next;
    });
  }

  // ---- email.oys.bio ----
  async function ask(url, body) {
    const r = await fetchFn(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'omit', cache: 'no-store', redirect: 'error',
      referrerPolicy: 'no-referrer', body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT),
    });
    let json = null;
    try { json = await r.json(); } catch { json = null; }
    return { status: r.status, json, date: r.headers && typeof r.headers.get === 'function' ? r.headers.get('date') : null };
  }
  // the body of a request, signed: the text of core/mail-sync.js stateText and nothing else
  async function signed(ctx, kind, action, ids) {
    const ts = Math.floor(now() / 1000) + ctx.skew, nonce = ms.newNonce();
    const sig = await ctx.account.signMessage({ message: ms.stateText({ address: ctx.me, ts, nonce, kind, action, ids }) });
    return kind === 'query' ? { address: ctx.me, ts, nonce, sig } : { address: ctx.me, ts, nonce, action, ids, sig };
  }
  // a request that did not go well -> its outcome; what to wait is kept with the state
  async function failed(ctx, g, out, a = null) {
    const t = now();
    await change(g, ctx.keyRaw, ctx.me, (st) => {
      if (out === 'nobox') return { ...st, srv: {}, nobox: t, fails: 0, retryAt: 0 }; // no mailbox: the chain's list as it is
      if (out === 'suspended') return { ...st, nobox: t, fails: 0, retryAt: 0 };
      const fails = (st.fails || 0) + 1;
      if (out === 'clock') {
        const skew = ms.skewOf(a && a.date, t);
        if (skew && skew !== st.skew) return { ...st, skew, fails, retryAt: 0 }; // the computer's clock is off: the server's time next
      }
      if (out === 'replay' && fails < 3) return { ...st, fails, retryAt: 0 };
      return { ...st, fails, retryAt: t + ms.waitOf(fails, out) };
    });
    return out;
  }
  // what waits, sent: one update per action, IDS_MAX ids each. -> 'ok', or the outcome that stopped it
  async function pushAll(ctx, g) {
    for (let n = 0; n < BATCHES; n++) {
      const batch = ms.outboxOf((await stateOf(ctx.keyRaw, ctx.me)).loc)[0];
      if (!batch) return 'ok';
      let a;
      try { a = await ask(ms.SYNC_UPDATE, await signed(ctx, 'update', batch.action, batch.ids)); } catch { return failed(ctx, g, 'offline'); }
      const out = ms.outcomeOf(a.status, a.json);
      let next = null;
      if (out === 'ok') next = await change(g, ctx.keyRaw, ctx.me, (st) => ({ ...st, loc: ms.sentLocal(st.loc, batch.action, batch.ids), fails: 0, retryAt: 0, nobox: 0 }));
      else if (out === 'missing') {
        // nothing was done: the letters the server does not hold stay in this wallet only, the others go again
        const miss = a.json.missing.filter((id) => batch.ids.includes(id));
        if (!miss.length) return failed(ctx, g, 'fail');
        next = await change(g, ctx.keyRaw, ctx.me, (st) => ({ ...st, loc: ms.missingLocal(st.loc, miss) }));
      } else return failed(ctx, g, out, a);
      if (!next) return 'stop';
    }
    return 'ok';
  }

  // ---- a run ----
  // manual: the Email tab is on view, or the user changed something; else the alarm, while the mail watch runs
  function sync(opts = {}) {
    if (running) { rerun = { manual: !!(opts.manual || (rerun && rerun.manual)) }; return running; }
    running = syncOnce(opts).catch(() => {}).finally(() => {
      running = null;
      const r = rerun;
      rerun = null;
      if (r) sync(r);
    });
    return running;
  }
  async function syncOnce({ manual = false } = {}) {
    const ctx = await who();
    if (!ctx) return;
    if (!manual) {
      const set = await watch.settings();
      if (!set.watch || set.mail === false) return;
    }
    const rows = await mailRows();
    if (!rows || !rows.on) return; // locked, or the Email tab of this account was never opened
    const g = gen;
    let st = await stateOf(ctx.keyRaw, ctx.me);
    const live = new Set((rows.list || []).map(ms.syncIdOf).filter(Boolean));
    if (await isOn()) st = (await talk(ctx, g, st, live, manual)) || st;
    await tidy(rows, st);
  }
  // the network part of a run -> the state after it (null: nothing new)
  async function talk(ctx, g, st, live, manual) {
    const t = now();
    if (t < (st.retryAt || 0)) return null;
    if (st.nobox && t - st.nobox < (manual ? QUERY_EVERY : ms.NOBOX_WAIT)) return null;
    ctx.skew = Number.isSafeInteger(st.skew) ? st.skew : 0;
    const pushed = await pushAll(ctx, g);
    if (pushed !== 'ok') return pushed === 'stop' ? null : stateOf(ctx.keyRaw, ctx.me);
    st = await stateOf(ctx.keyRaw, ctx.me);
    // nothing to ask about: a tab without letters asks nothing
    if (!live.size || t - (st.at || 0) < QUERY_EVERY) return st;
    let a;
    try { a = await ask(ms.SYNC_QUERY, await signed(ctx, 'query')); } catch { await failed(ctx, g, 'offline'); return stateOf(ctx.keyRaw, ctx.me); }
    const out = ms.outcomeOf(a.status, a.json);
    const srv = out === 'ok' ? ms.parseState(a.json, new Set([...live, ...Object.keys(st.loc || {})])) : null;
    if (!srv) { await failed(ctx, g, out === 'ok' ? 'fail' : out, a); return stateOf(ctx.keyRaw, ctx.me); }
    const at = now();
    return (await change(g, ctx.keyRaw, ctx.me, (x) => ({ ...x, srv, loc: ms.prune(ms.settle(x.loc, srv), live, at), at, fails: 0, retryAt: 0, nobox: 0 }))) || null;
  }
  // The notifications of new email: a letter deleted or in Trash leaves the list, a letter read is marked read there, and its alert of
  // the computer goes.
  async function tidy(rows, st) {
    if (!rows || !Array.isArray(rows.list) || !rows.list.length) return;
    const salt = await watch.saltOf(), drop = [], read = [];
    for (const m of rows.list) {
      const id = ms.syncIdOf(m);
      if (!id) continue;
      const v = ms.viewOf(m, st.srv[id], st.loc[id]);
      if (v.hidden) drop.push(idOf(salt, MAIL_NET, 'mail', id));
      else if (v.read) read.push(idOf(salt, MAIL_NET, 'mail', id));
    }
    if (!drop.length && !read.length) return;
    for (const id of (await watch.settle({ drop, read })) || []) clearAlert(id);
  }
  function later() {
    clearTimeout(timer);
    timer = setTimeout(() => { timer = null; sync({ manual: true }); }, PUSH_AFTER);
  }

  return {
    sync,
    isOn,
    // the Email tab's answer (mail-watch.js list) with the state of OysBio Mail: list (Inbox), trash, unread. refresh: the tab is on view
    async dress(rows, { refresh = false } = {}) {
      if (!rows || !rows.on) return rows;
      const ctx = await who();
      if (!ctx) return rows;
      const st = await stateOf(ctx.keyRaw, ctx.me);
      if (refresh && (await isOn())) sync({ manual: true });
      return { ...rows, ...ms.overlay(rows.list, st.srv, st.loc) };
    },
    // read, unread, to Trash, back from Trash, star: kept at once, sent a moment later (when the sync is on). -> the tab's answer
    async mark({ keys, action }) {
      if (!ms.SYNC_ACTIONS.includes(action)) throw new Error('Unknown action.');
      const ctx = await who();
      if (!ctx) return { locked: true };
      const rows = await mailRows();
      if (!rows || !rows.on) return rows;
      const live = new Set((rows.list || []).map(ms.syncIdOf).filter(Boolean));
      const ids = [...new Set(keys)].filter((k) => live.has(k));
      if (!ids.length) throw new Error('This message is no longer here.');
      const t = now();
      const st = (await change(gen, ctx.keyRaw, ctx.me, (x) => {
        let loc = x.loc || {};
        for (const id of ids) loc = ms.markLocal(loc, id, action, x.srv[id], t);
        return { ...x, loc };
      })) || (await stateOf(ctx.keyRaw, ctx.me));
      await tidy(rows, st).catch(() => {});
      if (await isOn()) later();
      return { ...rows, ...ms.overlay(rows.list, st.srv, st.loc) };
    },
    // a letter opened in the wallet is read in OysBio Mail too
    async opened(key) {
      if (!ms.ID_RE.test(String(key))) return;
      const ctx = await who();
      if (!ctx) return;
      const t = now();
      const st = await change(gen, ctx.keyRaw, ctx.me, (x) => {
        const l = x.loc[key], read = l && typeof l.r === 'boolean' ? l.r : ms.srvValue(x.srv[key], 'r');
        return read === true ? null : { ...x, loc: ms.markLocal(x.loc, key, 'read', x.srv[key], t) };
      });
      if (st && (await isOn())) later();
    },
    // the switch: off forgets what the server said (the chain's list as before) and sends nothing; the changes made in the wallet stay
    // and are sent when it is turned on again
    async setOn(on) {
      await L.set({ [SETTING]: { on: !!on } });
      if (on) { sync({ manual: true }); return { on: true }; }
      clearTimeout(timer);
      timer = null;
      const ctx = await who();
      if (ctx) {
        const g = gen;
        await activityTurn(async () => {
          if (g !== gen || (await S.get('keyRaw')).keyRaw !== ctx.keyRaw) return;
          const out = {};
          for (const [k, v] of Object.entries(await L.get(null))) {
            if (!KEY_RE.test(k)) continue;
            try { const st = await openWithKey(ctx.keyRaw, v); out[k] = await sealWithKey(ctx.keyRaw, { ...st, srv: {}, at: 0, fails: 0, retryAt: 0, nobox: 0 }); } catch { /* left as it is */ }
          }
          if (Object.keys(out).length) await L.set(out);
        });
      }
      return { on: false };
    },
    // a new password: every account's state sealed again under the new key, for the one write of changePassword (background.js)
    async resealed(oldKey, newKey) {
      const out = {};
      for (const [k, v] of Object.entries(await L.get(null))) {
        if (!KEY_RE.test(k)) continue;
        try { out[k] = await sealWithKey(newKey, await openWithKey(oldKey, v)); } catch { /* left as it is */ }
      }
      return out;
    },
    // a reset: every run under way writes nothing, nothing waits
    forget() { gen++; clearTimeout(timer); timer = null; rerun = null; },
    // resolves when no run is under way and none follows (the tests wait on it)
    async idle() { while (running) await running; },
  };
}
