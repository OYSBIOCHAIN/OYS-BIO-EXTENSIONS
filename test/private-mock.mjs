// A stand-in for the validators' private transaction service, for the tests of the wallet: the format of API.md with
// throwaway attestor keys, balances in memory, and the ways a service can misbehave. Built on the shared file
// (src/core/private-tx-core.js), never part of the extension. Level with private-tx/ of 15 December 2026:
//   - info has `time` and a service key of the day, { key, from, until, signatures }: a new one every `every` seconds,
//     valid for `valid` seconds, the old one opens boxes for `keep` seconds more and is then forgotten;
//   - limits with minDeposit and firstAmount: a deposit below 1 OYS is credited to nobody, and a send below 1 OYS to an
//     address without a private balance is refused with `first`;
//   - the refusal codes of the service (order, signature, expired, nonce, balance, first, key, time, paused, waiting,
//     stopped, busy, unknown), a registration of an address without an account answered with `held`.
import { privateKeyToAccount } from 'viem/accounts';
import * as C from '../src/core/private-tx-core.js';

const key = (n) => `0x${String(n).repeat(64).slice(0, 64)}`;
export const ATTESTORS = [privateKeyToAccount(key(7)), privateKeyToAccount(key(8)), privateKeyToAccount(key(9))];
export const STRANGER = privateKeyToAccount(key(6));
export const TEST_NET = { chainId: 69798, vault: C.VAULT, threshold: 2, attestors: ATTESTORS.map((a) => a.address.toLowerCase()) };
const ID = TEST_NET.chainId;
const ZERO = `0x${'00'.repeat(32)}`;
const hex32 = () => C.toHex(C.randomBytes(32));
const ONE = C.formatAmount(C.LIMITS.firstAmount);
export const LIMITS_INFO = {
  minAmount: String(C.LIMITS.minAmount), minDeposit: String(C.LIMITS.minDeposit), firstAmount: String(C.LIMITS.firstAmount), maxRecipients: C.LIMITS.maxRecipients, withdrawFee: String(C.LIMITS.withdrawFee), maxValid: C.LIMITS.maxValid,
  ordersPerDay: 100, recipientsPerDay: 1000, withdrawalsPerDay: 20, withdrawPerDay: '5000000000000000000000',
};

export async function privateMock({ now = () => Math.floor(Date.now() / 1000), every = 86400, valid = 93600, keep = 600 } = {}) {
  const signed = (hash, who = ATTESTORS.slice(0, 2)) => Promise.all(who.map((a) => a.sign({ hash })));
  // the keys that requests are sealed to, the newest last
  let keys = [];
  async function newKey(who) {
    const p = C.boxKeyPair();
    const k = { privateKey: p.privateKey, key: p.publicKey, from: now(), until: now() + valid, gone: null };
    k.signatures = await signed(C.serviceKeyHash(ID, k), who);
    keys.push(k);
    return k;
  }
  await newKey();
  // as ServiceKeys.turn() of the service: the key of the day, and the old ones erased `keep` seconds after
  async function turn() {
    const t = now();
    if (t - keys.at(-1).from >= every) await newKey();
    keys.forEach((k, i) => { if (i < keys.length - 1) k.gone ??= t + keep; });
    keys = keys.filter((k, i) => i === keys.length - 1 || t < Math.min(k.gone ?? Infinity, k.until));
  }
  const certificate = () => { const k = keys.at(-1); return { key: k.key, from: k.from, until: k.until, signatures: k.signatures }; };
  const openRequest = (box) => {
    for (const k of [...keys].reverse()) { try { return { ...C.openBox(k.privateKey, box, 'request'), privateKey: k.privateKey }; } catch { /* another key */ } }
    throw new Error('not for any key');
  };

  const accounts = new Map(); // owner -> { balance, nonce, key, number, entries, known }
  const taken = new Map(); // order hash -> { receipt, waits }
  const acct = (a) => { const k = a.toLowerCase(); if (!accounts.has(k)) accounts.set(k, { balance: 0n, nonce: 0, key: null, number: 0, entries: [], known: false }); return accounts.get(k); };
  const has = (a) => accounts.has(a.toLowerCase()) && accounts.get(a.toLowerCase()).known; // has a private balance (an account in the book)
  const vault = { held: 0n }; // what the vault holds, credited or not
  const owed = () => [...accounts.values()].reduce((n, a) => n + a.balance + (a.out || []).reduce((m, w) => m + BigInt(w.left), 0n), 0n);
  const calls = []; // every request as it arrived, and what was in it
  let unreadable = 0; // boxes that no key of the service opens
  // what a test turns on: 'state' of the service, how many answers wait, broken receipts, lies, silence
  const faults = { state: 'open', waits: 0, receipt: null, silent: 0, refuse: null, raw: null, info: null, balance: null };

  const step = async (order, lines, { who } = {}) => {
    const at = now();
    const places = new Map();
    while (places.size < lines.length) { const p = C.randomBytes(1)[0]; if (![...places.values()].includes(p)) places.set(places.size, p); }
    const tree = C.lineTree(lines, () => C.randomBytes(32), (i) => places.get(i));
    const base = { v: 1, chainId: ID, at, order, rest: hex32(), lines: tree.root };
    const signatures = await signed(C.headHash(base), who);
    return { base: { ...base, signatures }, line: (i) => ({ ...base, line: tree.receiptLine(i), signatures }) };
  };
  const give = (a, entry) => { const x = acct(a); x.entries.unshift({ n: (x.entries[0] ? x.entries[0].n : 0) + 1, entry }); };

  // a transfer to the vault, as the chain shows it: from 1 OYS on it is credited to the sender, below that to nobody
  async function deposit(to, amount, tx = hex32()) {
    vault.held += BigInt(amount);
    if (BigInt(amount) < C.LIMITS.minDeposit) return false;
    const s = await step(hex32(), [{ kind: 2, account: to.toLowerCase(), other: C.VAULT, amount: BigInt(amount), ref: tx }]);
    const x = acct(to);
    x.balance += BigInt(amount);
    x.known = true;
    give(to, { v: 1, kind: 'added', at: s.base.at, amount: String(amount), tx, block: 630000, receipt: s.line(0) });
    return true;
  }
  async function pay(order) { // a transfer or a withdrawal, all or nothing
    const me = acct(order.from);
    const hash = C.orderHash(order, ID);
    const list = order.type === 'many' ? order.recipients : order.type === 'one' ? [[order.to, order.amount]] : [];
    me.balance -= C.totalOf(order) + (order.fee ? BigInt(order.fee) : 0n);
    me.nonce++;
    const s = await step(hash, list.map(([a, v]) => ({ kind: 1, account: a, other: order.from, amount: BigInt(v), ref: ZERO })));
    give(order.from, { v: 1, kind: order.type === 'withdraw' ? 'withdrawal' : 'sent', at: s.base.at, order, receipt: s.base });
    list.forEach(([a, v], i) => { const x = acct(a); x.balance += BigInt(v); x.known = true; give(a, { v: 1, kind: 'received', at: s.base.at, amount: v, from: order.from, receipt: s.line(i) }); });
    return s.base;
  }

  const err = (code, message, more = {}) => ({ error: { code, message, ...more } });
  async function order(body) {
    if (faults.refuse) { const f = faults.refuse; if (!f.keep) faults.refuse = null; if (f.take) taken.set(C.orderHash(body.order, ID), { receipt: await pay(body.order), waits: 0 }); return err(f.code, f.message || 'It is not clear whether this was taken in. Send the same request again.'); }
    try { C.checkOrder(body.order); } catch (e) { return err('order', e.message, e.line === undefined ? {} : { line: e.line }); }
    if (body.order.type === 'key') return err('order', 'This request cannot be read.');
    if (!C.orderSigned(body.order, ID, body.signature)) return err('signature', 'This signature does not belong to the account.');
    const o = body.order;
    const hash = C.orderHash(o, ID);
    if (!taken.has(hash)) {
      if (faults.state === 'stopped') return err('stopped', 'The validators have stopped and an operator has to look. Balances are kept. Nothing was sent.');
      if (faults.state === 'paused') return err('paused', 'Private transactions are paused.');
      if (faults.state === 'waiting') return err('waiting', 'Fewer than two validators answer at the moment. Nothing was sent.');
      if (o.deadline < now()) return err('expired', 'This order has expired. Sign it again.');
      if (o.deadline > now() + C.LIMITS.maxValid + 120) return err('order', 'An order can be valid for at most 15 minutes.');
      const me = acct(o.from);
      if (me.nonce !== o.nonce) return err('nonce', 'This wallet has sent another order in the meantime. Load the balance and sign again.');
      if (me.balance < C.totalOf(o) + (o.fee ? BigInt(o.fee) : 0n)) return err('balance', 'The private balance is too small.');
      const list = o.type === 'many' ? o.recipients : o.type === 'one' ? [[o.to, o.amount]] : [];
      if (list.some(([to, v]) => BigInt(v) < C.LIMITS.firstAmount && !has(to))) return err('first', o.type === 'many' ? `At least one of these addresses has no private balance yet. The first amount for it is at least ${ONE} OYS.` : `The first amount for an address without a private balance is at least ${ONE} OYS.`);
      taken.set(hash, { receipt: await pay(o), waits: faults.waits });
      faults.waits = 0;
    }
    const t = taken.get(hash);
    if (t.waits > 0) { t.waits--; return { state: 'waiting', order: hash }; }
    return { state: 'final', order: hash, receipt: faults.receipt ? await faults.receipt(structuredClone(t.receipt), api) : t.receipt };
  }
  async function register(body) {
    let o;
    try { o = C.checkOrder(body.order); } catch (e) { return err('order', e.message); }
    if (o.type !== 'key') return err('order', 'This request cannot be read.');
    if (!C.orderSigned(o, ID, body.signature)) return err('signature', 'This signature does not belong to the account.');
    const me = acct(o.owner);
    if (me.number === o.number && me.key === o.key) return { state: 'final', ...(has(o.owner) ? {} : { held: true }) };
    if (me.number >= o.number) return err('key', 'Another history key of this wallet is registered.', { number: me.number });
    if (Math.abs(o.time - now()) > C.LIMITS.maxValid) return err('expired', 'This order has expired. Sign it again.');
    me.key = o.key;
    me.number = o.number;
    return { state: 'final', ...(has(o.owner) ? {} : { held: true }) };
  }
  // a signed sum of what is owed and what the vault holds; root: a tree with the given leaf, or nothing in particular
  async function sum(leaf = hex32()) {
    const other = hex32();
    const st = { root: C.balanceNode(leaf, other), owed: String(owed()), held: String(vault.held), block: 630000, at: now() - 240 };
    const rest = { v: 1, chainId: ID, at: st.at, order: C.statementHash({ ...st, chainId: ID }), rest: hex32(), lines: hex32() };
    return { statement: { ...st, receipt: { ...rest, signatures: await signed(C.headHash(rest)) } }, other };
  }
  async function reading(body, eph, privateKey) {
    const me = acct(body.owner);
    if (!me.key || me.number !== body.number || !C.readAllowed(privateKey, me.key, body, eph)) return err('key', 'Open the private history with this wallet first.');
    if (Math.abs(body.time - now()) > 120) return err('time', 'The clock of this device is wrong by more than 2 minutes.');
    if (body.method === 'history') {
      const from = body.before === undefined ? me.entries : me.entries.filter((e) => e.n < body.before);
      const page = from.slice(0, body.limit ?? 20);
      return { items: page.map((e) => ({ n: e.n, number: me.number, box: e.raw || C.sealEntry(me.key, e.entry) })), next: from.length > page.length ? page.at(-1).n : null };
    }
    const blind = hex32();
    const salt = hex32();
    const mine = String(me.balance + (me.out || []).reduce((m, w) => m + BigInt(w.left), 0n));
    const { statement, other } = await sum(C.balanceLeaf(salt, C.accountId(body.owner, blind), mine));
    const proof = me.known ? { blind, salt, amount: mine, index: 0, path: [other] } : null;
    const b = { owner: body.owner, account: me.known, balance: String(me.balance), final: String(me.balance), nonce: me.nonce, state: faults.state, open: me.out || [], today: { orders: 98, recipients: 997, withdrawals: 20, withdraw: '5000000000000000000000' }, statement, proof };
    return faults.balance ? faults.balance(b) : b;
  }

  async function info() {
    await turn();
    const i = { time: now(), chainId: ID, vault: C.VAULT, attestors: TEST_NET.attestors, threshold: 2, limits: LIMITS_INFO, confirmations: 20, state: faults.state, serviceKey: certificate(), link: {}, statement: (await sum()).statement, pause: null, limited: null };
    return faults.info ? faults.info(i, api) : i;
  }
  // one JSON-RPC call; returns undefined for a method that is not of the private service
  async function rpc({ method, params = [] }) {
    if (method === 'oys_privateInfo') return { result: await info() };
    if (!['oys_sendPrivateTransaction', 'oys_getPrivateBalance', 'oys_getPrivateTransactions'].includes(method)) return undefined;
    await turn();
    if (faults.silent > 0) { faults.silent--; if (faults.silentAfter) { const o = openRequest(params[0]); if (o.value.method === 'order') await order(o.value); } throw new Error('silent'); }
    let o;
    try { o = openRequest(params[0]); } catch { unreadable++; return { error: { code: -32602, message: 'This request cannot be read. Load the service key again.' } }; }
    const body = o.value;
    calls.push({ rpc: method, box: params[0], body });
    const want = { order: 'oys_sendPrivateTransaction', register: 'oys_sendPrivateTransaction', balance: 'oys_getPrivateBalance', history: 'oys_getPrivateTransactions' }[body.method];
    const out = want !== method ? err('order', 'This request cannot be read.') : body.method === 'order' ? await order(body) : body.method === 'register' ? await register(body) : await reading(body, o.eph, o.privateKey);
    if (faults.raw !== null) return { result: faults.raw };
    return { result: C.sealAnswer(o, out) };
  }
  // fetch as the wallet calls it
  const fetchImpl = async (url, init) => {
    const q = JSON.parse(init.body);
    const r = (await rpc(q)) ?? { error: { code: -32601, message: 'no such method' } };
    return { status: 200, json: async () => ({ jsonrpc: '2.0', id: q.id, ...r }) };
  };
  const api = {
    rpc, fetchImpl, calls, faults, deposit, acct, has, taken, signed, step, give, vault, certificate,
    get keys() { return keys; },
    get unreadable() { return unreadable; },
    // a new key now; the old ones are forgotten at once unless `keepOld`. who: the attestors that sign it
    rotate: async (who, { keepOld = false } = {}) => { const k = await newKey(who); if (!keepOld) keys = [k]; return k; },
  };
  return api;
}
