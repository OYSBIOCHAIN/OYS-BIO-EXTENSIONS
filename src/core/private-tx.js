// Private transactions on the OysBio Testnet (0.8.0): the wallet's client of the validators' service. The format is in
// private-tx-core.js, the same file the app and the service use (audit/private-tx-20261214/API.md).
//
// What this file keeps apart:
//   - requests go out only as boxes encrypted to a service key of today: one that two of the three pinned validators
//     signed together with its first and its last second, and whose time has not run out. Nothing is encrypted to any
//     other key, and nothing at all while the clock of this device and the one of the service differ by more than 15
//     minutes. A key whose time is over is loaded again before the next request;
//   - "final" counts only with a receipt of exactly this order that two of the three validators signed. Anything else
//     is "not confirmed", never "sent";
//   - the signature that makes the history key is made here, turned into the key and dropped. Keys live in this object
//     (memory) and are gone with clear(), which the wallet calls when it locks;
//   - nothing is written anywhere and nothing is logged.
import {
  checkServiceKey, request, readRequest, historyKeyText, historyKey, historyKeyOrder, sendOrder, sendManyOrder, withdrawOrder, checkOrder, typedData, orderHash, orderSigned,
  checkReceipt, openEntry, checkStatement, checkBalanceProof, totalOf, formatAmount, LIMITS,
} from './private-tx-core.js';

const KINDS = ['sent', 'received', 'added', 'withdrawal', 'paid', 'opening'];
const STATES = ['open', 'waiting', 'paused', 'stopped'];
const stateOf = (s) => (STATES.includes(s) ? s : 'waiting');
const MAX_KEY_NUMBER = 999;
const CLOCK = 900; // seconds the clock of this device and the one of the service may differ
// the only answers that end an order which may already have been taken in: it was not, and cannot be any more
const FIRM = new Set(['order', 'signature', 'expired', 'nonce', 'balance', 'contract', 'key']);
// the answer got lost, or says itself that it does not know: the order can be in the book, so it is asked again as it is
const LOST = new Set(['offline', 'answer', 'unknown']);
// A small amount to an address that has no private balance yet is refused by the service (API.md, section 5). The
// wallet cannot know that before; it says it in its own words, the same as the app.
const FIRST_ONE = `The first amount for an address without a private balance is at least ${formatAmount(LIMITS.firstAmount)} OYS.`;
const FIRST_MANY = `At least one of these addresses has no private balance yet. The first amount for it is at least ${formatAmount(LIMITS.firstAmount)} OYS.`;
// texts of the service are shown as plain text, one line, not longer than this
const clean = (s, max = 220) => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ').trim().slice(0, max);
const isWei = (v) => typeof v === 'string' && /^\d{1,30}$/.test(v);
const isAddr = (v) => typeof v === 'string' && /^0x[0-9a-f]{40}$/.test(v);
const isHash = (v) => typeof v === 'string' && /^0x[0-9a-f]{64}$/.test(v);
const isTime = (v) => Number.isSafeInteger(v) && v > 0 && v < 1e11;

export class PrivateError extends Error {
  constructor(message, code, more = {}) {
    super(message);
    this.code = code;
    Object.assign(this, more);
  }
}
const OFFLINE = 'The private service does not answer right now. Your private balance is safe; try again in a moment.';

export function privateClient({ url, network, fetchImpl = (...a) => fetch(...a), now = () => Date.now(), wait = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const chainId = network.chainId;
  const local = () => Math.floor(now() / 1000);
  let offset = 0; // a device whose clock is a little wrong goes by the clock of the service (never by more than CLOCK)
  const sec = () => local() + offset;
  const keys = new Map(); // `${owner}|${number}` -> the history key
  let epoch = 0; // goes up with clear(): what was started before a lock keeps nothing after it
  let svc = null;

  async function rpc(method, params) {
    let r;
    let j = null;
    try {
      r = await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(20000) });
      j = await r.json();
    } catch {
      throw new PrivateError(r && r.status === 429 ? 'Too many requests at the moment. Try again in a minute.' : OFFLINE, r && r.status === 429 ? 'busy' : 'offline');
    }
    if (!j || typeof j !== 'object') throw new PrivateError(OFFLINE, 'offline');
    if (j.error) {
      const c = j.error.code;
      if (c === -32601) throw new PrivateError('Private transactions are not running on the Testnet yet.', 'missing');
      if (c === -32602) throw new PrivateError('The private service could not read the request. Nothing was sent.', 'box');
      if (c === -32005) throw new PrivateError('Too many requests at the moment. Try again in a minute.', 'busy');
      throw new PrivateError(OFFLINE, 'offline');
    }
    return j.result;
  }

  // What the service says about itself, kept for a minute, and never past the last second of its key. Its time must be
  // within 15 minutes of this device's clock: with another time than the real one a service could get an order that it
  // can hold back for hours. The key must be in force and carry the signatures of two pinned validators; when there is
  // none yet (the second validator has not signed today's), key is null and nothing can be sent.
  async function info(fresh = false) {
    if (!fresh && svc && svc.info.key && now() - svc.at < 60000 && sec() <= svc.info.until) return svc.info;
    svc = null; // what fails to be read again is not used in its place
    const i = await rpc('oys_privateInfo', []);
    if (!i || typeof i !== 'object' || i.chainId !== chainId || String(i.vault).toLowerCase() !== network.vault) throw new PrivateError('The private service is not the one of the OysBio Testnet. Nothing was sent to it.', 'service');
    const d = typeof i.time === 'number' ? i.time - local() : NaN;
    if (!Number.isFinite(d) || Math.abs(d) > CLOCK) throw new PrivateError('The clock of this device and the one of the private service differ by more than 15 minutes. Let your device set its time by itself, then try again. Nothing was sent.', 'clock');
    offset = Math.abs(d) > 5 ? Math.trunc(d) : 0;
    let key = null;
    let until = 0;
    if (i.serviceKey != null) {
      try {
        key = checkServiceKey(i.serviceKey, network, sec());
        until = i.serviceKey.until;
      } catch {
        throw new PrivateError('The key of the private service is not signed by enough validators, or it is out of date. Nothing was sent to it.', 'service');
      }
    }
    const l = i.limits && typeof i.limits === 'object' ? i.limits : {};
    svc = { at: now(), info: { key, until, state: stateOf(i.state), fee: l.withdrawFee, minDeposit: isWei(l.minDeposit) ? l.minDeposit : null, confirmations: Number.isSafeInteger(i.confirmations) ? i.confirmations : 20 } };
    return svc.info;
  }

  // One sealed request and its answer. When the service cannot read the box (it has a new key), or says that the clocks
  // differ, once more after `info` was read again.
  async function exchange(method, make) {
    for (let fresh = false; ; fresh = true) {
      const i = await info(fresh);
      if (!i.key) throw new PrivateError('The validators have to sign the key of the private service first. Nothing was sent. Try again in a moment.', 'waiting');
      const q = make(i.key);
      let a;
      try {
        a = await rpc(method, [q.box]);
      } catch (e) {
        if (e.code === 'box' && !fresh) continue;
        throw e;
      }
      let out;
      try {
        out = q.open(a && typeof a === 'object' ? a.box : a);
      } catch {
        throw new PrivateError('The answer of the private service cannot be read.', 'answer');
      }
      if (!out || typeof out !== 'object') throw new PrivateError('The answer of the private service cannot be read.', 'answer');
      if (out.error && out.error.code === 'time' && !fresh) continue;
      return out;
    }
  }
  const refused = (e) => new PrivateError(clean(e.message) || 'The private service refused this.', clean(e.code, 20), { ...(Number.isSafeInteger(e.line) ? { line: e.line } : {}), ...(Number.isSafeInteger(e.number) ? { number: e.number } : {}) });

  // the history key of an account, from one signature of it that never leaves this function
  async function key(account, number = 1) {
    if (!Number.isSafeInteger(number) || number < 1 || number > MAX_KEY_NUMBER) throw new PrivateError('Unknown history key.', 'key');
    const owner = account.address.toLowerCase();
    const id = `${owner}|${number}`;
    const started = epoch;
    if (!keys.has(id)) {
      const k = historyKey({ owner, chainId, number, signature: await account.signMessage({ message: historyKeyText(owner, chainId, number) }) });
      if (started !== epoch) throw new PrivateError('Unlock the wallet first.', 'locked');
      keys.set(id, k);
    }
    return keys.get(id);
  }

  async function read(account, method, number, more = {}) {
    const k = await key(account, number);
    const out = await exchange(method === 'balance' ? 'oys_getPrivateBalance' : 'oys_getPrivateTransactions', (serviceKey) => readRequest(serviceKey, method, { owner: account.address, key: k, now: sec(), ...more }));
    if (out.error) throw refused(out.error);
    return out;
  }

  // the balance, and what the validators last signed that they owe this account
  async function balance(account, number = 1) {
    const b = await read(account, 'balance', number);
    if (String(b.owner ?? '').toLowerCase() !== account.address.toLowerCase() || !isWei(b.balance) || !Number.isSafeInteger(b.nonce) || b.nonce < 0) throw new PrivateError('The answer of the private service cannot be read.', 'answer');
    let listed = null;
    let listProblem = '';
    if (b.proof && b.statement) {
      try {
        checkStatement(b.statement, network);
        listed = { amount: String(checkBalanceProof(b.proof, b.statement, account.address)), at: b.statement.at };
      } catch {
        listProblem = 'The validators\' signed list does not confirm this balance.';
      }
    }
    const t = b.today && typeof b.today === 'object' ? b.today : {};
    const left = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
    return {
      balance: b.balance, nonce: b.nonce, state: stateOf(b.state), listed, listProblem, account: b.account === true,
      open: (Array.isArray(b.open) ? b.open : []).filter((o) => o && isWei(o.left) && isAddr(o.to)).slice(0, 20).map((o) => ({ to: o.to, left: o.left })),
      today: { orders: left(t.orders), recipients: left(t.recipients), withdrawals: left(t.withdrawals), withdraw: isWei(t.withdraw) ? t.withdraw : null },
    };
  }

  // an opened envelope in fixed fields, whatever was in it. A receipt that does not fit is said, never hidden.
  function row(n, e) {
    const r = { n, kind: KINDS.includes(e.kind) ? e.kind : 'unknown', at: isTime(e.at) ? e.at : null, verified: e.verified === true, problem: e.verified === true ? '' : clean(e.problem) || 'The receipt does not fit this entry.' };
    r.signers = r.verified ? e.receipt.signatures.length : 0;
    r.order = e.receipt && isHash(e.receipt.order) ? e.receipt.order : null;
    if (r.kind === 'sent' || r.kind === 'withdrawal') {
      const o = e.order && typeof e.order === 'object' ? e.order : {};
      const list = o.type === 'many' ? o.recipients : [[o.to, o.amount]];
      r.recipients = (Array.isArray(list) ? list : []).filter((x) => Array.isArray(x) && isAddr(x[0]) && isWei(x[1])).slice(0, LIMITS.maxRecipients).map(([a, v]) => [a, v]);
      r.amount = String(r.recipients.reduce((s, [, v]) => s + BigInt(v), 0n));
      r.fee = r.kind === 'withdrawal' && isWei(o.fee) ? o.fee : null;
    } else {
      r.amount = isWei(e.amount) ? e.amount : null;
      r.from = isAddr(e.from) ? e.from : null;
      r.to = isAddr(e.to) ? e.to : null;
      r.tx = isHash(e.tx) ? e.tx : null;
    }
    return r;
  }
  async function history(account, number = 1, { before = null, limit = 20 } = {}) {
    const h = await read(account, 'history', number, { limit, ...(Number.isSafeInteger(before) ? { before } : {}) });
    const items = [];
    for (const x of (Array.isArray(h.items) ? h.items : []).slice(0, 50)) {
      const n = x && Number.isSafeInteger(x.n) ? x.n : 0;
      try {
        items.push(row(n, openEntry(await key(account, x.number ?? 1), x.box, { owner: account.address, network })));
      } catch (e) {
        if (e.code === 'locked') throw e;
        items.push({ n, kind: 'unknown', at: null, amount: null, verified: false, signers: 0, order: null, problem: 'This entry cannot be opened with the key of this wallet.' });
      }
    }
    return { items, next: Number.isSafeInteger(h.next) ? h.next : null };
  }

  // an order ready to sign; recipients: [[address as written, wei]], already checked by checkRecipients
  function build(from, { kind, recipients, to, amount }, nonce) {
    const t = { from, nonce, now: sec() };
    const order = kind === 'withdraw' ? withdrawOrder({ ...t, to, amount, fee: LIMITS.withdrawFee })
      : recipients.length === 1 ? sendOrder({ ...t, to: recipients[0][0], amount: recipients[0][1] })
        : sendManyOrder({ ...t, recipients });
    return checkOrder(order);
  }
  const spends = (order) => totalOf(order) + (order.type === 'withdraw' ? BigInt(order.fee) : 0n);

  async function signOrder(account, order) {
    const { types: { EIP712Domain, ...types }, primaryType, domain, message } = typedData(checkOrder(order), chainId);
    const signature = await account.signTypedData({ domain, types, primaryType, message });
    if (!orderSigned(order, chainId, signature)) throw new PrivateError('The signature does not fit the order. Nothing was sent.', 'signature');
    return signature;
  }

  // Hands over a signed order, the same one again until it is final or the tries are used up.
  //   { state: 'final', order, at, signers }        two validators signed exactly this order
  //   { state: 'waiting', order }                   taken in, or the answer was lost: ask again with the same order
  //   { state: 'unconfirmed', order, problem }      the service says final, but the receipt does not prove it
  // Throws when the service refused it and it cannot have been taken in before (nothing happened).
  async function submit({ order, signature }, { tries = 5, again = false } = {}) {
    const hash = orderHash(order, chainId);
    let unsure = again;
    for (let i = 0; i < tries; i++) {
      if (i) await wait(3000);
      let a;
      try {
        a = await exchange('oys_sendPrivateTransaction', (serviceKey) => request(serviceKey, { method: 'order', order, signature }));
        if (a.error) throw refused(a.error);
      } catch (e) {
        if (!(e instanceof PrivateError)) throw e;
        if (unsure ? FIRM.has(e.code) : !LOST.has(e.code)) throw e.code === 'first' ? new PrivateError(order.type === 'many' ? FIRST_MANY : FIRST_ONE, 'first') : e;
        unsure = true;
        continue;
      }
      if (a.state === 'final') {
        try {
          if (!a.receipt || a.receipt.order !== hash) throw new Error('The receipt is for another order.');
          const { signers } = checkReceipt(a.receipt, network);
          return { state: 'final', order: hash, at: a.receipt.at, signers: signers.length };
        } catch (e) {
          return { state: 'unconfirmed', order: hash, problem: clean(e.message) };
        }
      }
      unsure = true;
    }
    return { state: 'waiting', order: hash };
  }

  // registers the history key; returns its number (a newer one when the owner has replaced it on another device)
  async function open(account, number = 1) {
    await info(); // the time in the order is the one of the service
    for (let i = 0, n = number; i < 6; i++) {
      const order = historyKeyOrder({ owner: account.address, key: (await key(account, n)).publicKey, number: n, now: sec() });
      const signature = await signOrder(account, order);
      const a = await exchange('oys_sendPrivateTransaction', (serviceKey) => request(serviceKey, { method: 'register', order, signature }));
      if (a.error) {
        const e = refused(a.error);
        if (e.code === 'key' && e.number > n && e.number <= MAX_KEY_NUMBER) { n = e.number; continue; }
        throw e;
      }
      if (a.state === 'final') return n;
      await wait(3000);
    }
    throw new PrivateError('Enough validators have to take in the key, and not all of them answered yet. Try again in a moment.', 'waiting');
  }

  // time: unix seconds by the clock of the service, as far as it was last read (orders are made with it)
  return { info, key, balance, history, build, spends, signOrder, submit, open, time: sec, action: (order) => typedData(order, chainId).message.action, hash: (order) => orderHash(order, chainId), clear: () => { epoch++; keys.clear(); svc = null; } };
}
