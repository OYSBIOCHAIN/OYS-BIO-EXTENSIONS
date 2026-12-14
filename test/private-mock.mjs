// A stand-in for the validators' private transaction service, for the tests of the wallet: the format of API.md with
// throwaway attestor keys, balances in memory, and the ways a service can misbehave. Built on the shared file
// (src/core/private-tx-core.js), never part of the extension.
import { privateKeyToAccount } from 'viem/accounts';
import * as C from '../src/core/private-tx-core.js';

const key = (n) => `0x${String(n).repeat(64).slice(0, 64)}`;
export const ATTESTORS = [privateKeyToAccount(key(7)), privateKeyToAccount(key(8)), privateKeyToAccount(key(9))];
export const STRANGER = privateKeyToAccount(key(6));
export const TEST_NET = { chainId: 69798, vault: C.VAULT, threshold: 2, attestors: ATTESTORS.map((a) => a.address.toLowerCase()) };
const ID = TEST_NET.chainId;
const ZERO = `0x${'00'.repeat(32)}`;
const hex32 = () => C.toHex(C.randomBytes(32));

export async function privateMock({ now = () => Math.floor(Date.now() / 1000) } = {}) {
  let svc = C.boxKeyPair();
  const signed = (hash, who = ATTESTORS.slice(0, 2)) => Promise.all(who.map((a) => a.sign({ hash })));
  let keySignatures = await signed(C.serviceKeyHash(ID, svc.publicKey));
  const accounts = new Map(); // owner -> { balance, nonce, key, number, entries }
  const taken = new Map(); // order hash -> { receipt, waits }
  const acct = (a) => { const k = a.toLowerCase(); if (!accounts.has(k)) accounts.set(k, { balance: 0n, nonce: 0, key: null, number: 0, entries: [] }); return accounts.get(k); };
  const calls = []; // every request as it arrived, and what was in it
  // what a test turns on: 'state' of the service, how many answers wait, broken receipts, lies, silence
  const faults = { state: 'open', waits: 0, receipt: null, silent: 0, refuse: null, raw: null, info: null, stale: false };

  const step = async (order, lines, { who } = {}) => {
    const at = now();
    const tree = C.lineTree(lines, () => C.randomBytes(32));
    const base = { v: 1, chainId: ID, at, order, rest: hex32(), lines: tree.root };
    const signatures = await signed(C.headHash(base), who);
    return { base: { ...base, signatures }, line: (i) => ({ ...base, line: tree.receiptLine(i), signatures }) };
  };
  const give = (a, entry) => { const x = acct(a); x.entries.unshift({ n: (x.entries[0] ? x.entries[0].n : 0) + 1, entry }); };

  async function deposit(to, amount, tx = hex32()) {
    const s = await step(hex32(), [{ kind: 2, account: to.toLowerCase(), other: C.VAULT, amount: BigInt(amount), ref: tx }]);
    acct(to).balance += BigInt(amount);
    give(to, { v: 1, kind: 'added', at: s.base.at, amount: String(amount), tx, block: 630000, receipt: s.line(0) });
  }
  async function pay(order) { // a transfer or a withdrawal, all or nothing
    const me = acct(order.from);
    const hash = C.orderHash(order, ID);
    const list = order.type === 'many' ? order.recipients : order.type === 'one' ? [[order.to, order.amount]] : [];
    me.balance -= C.totalOf(order) + (order.fee ? BigInt(order.fee) : 0n);
    me.nonce++;
    const s = await step(hash, list.map(([a, v]) => ({ kind: 1, account: a, other: order.from, amount: BigInt(v), ref: ZERO })));
    give(order.from, { v: 1, kind: order.type === 'withdraw' ? 'withdrawal' : 'sent', at: s.base.at, order, receipt: s.base });
    list.forEach(([a, v], i) => { acct(a).balance += BigInt(v); give(a, { v: 1, kind: 'received', at: s.base.at, amount: v, from: order.from, receipt: s.line(i) }); });
    return s.base;
  }

  async function order(body) {
    const err = (code, message, more = {}) => ({ error: { code, message, ...more } });
    if (faults.refuse) { const f = faults.refuse; if (!f.keep) faults.refuse = null; if (f.take) taken.set(C.orderHash(body.order, ID), { receipt: await pay(body.order), waits: 0 }); return err(f.code, f.message); }
    const hash = C.orderHash(body.order, ID);
    if (!taken.has(hash)) {
      if (faults.state === 'paused') return err('paused', 'Private transactions are paused.');
      try { C.checkOrder(body.order); } catch (e) { return err('order', e.message, e.line === undefined ? {} : { line: e.line }); }
      if (!C.orderSigned(body.order, ID, body.signature)) return err('signature', 'This signature does not belong to the account.');
      if (body.order.deadline < now()) return err('expired', 'This order has expired. Sign it again.');
      const me = acct(body.order.from);
      if (!me.key) return err('key', 'Open the private history with this wallet first.');
      if (me.nonce !== body.order.nonce) return err('nonce', 'This wallet has sent another order in the meantime. Load the balance and sign again.');
      if (me.balance < C.totalOf(body.order) + (body.order.fee ? BigInt(body.order.fee) : 0n)) return err('balance', 'The private balance is too small.');
      taken.set(hash, { receipt: await pay(body.order), waits: faults.waits });
      faults.waits = 0;
    }
    const t = taken.get(hash);
    if (t.waits > 0) { t.waits--; return { state: 'waiting', order: hash }; }
    return { state: 'final', order: hash, receipt: faults.receipt ? await faults.receipt(structuredClone(t.receipt), api) : t.receipt };
  }
  async function register(body) {
    const o = C.checkOrder(body.order);
    if (!C.orderSigned(o, ID, body.signature)) return { error: { code: 'signature', message: 'This signature does not belong to the account.' } };
    const me = acct(o.owner);
    if (me.number > o.number) return { error: { code: 'key', message: 'This wallet has a newer history key.', number: me.number } };
    me.key = o.key;
    me.number = o.number;
    return { state: 'final' };
  }
  async function reading(body, eph) {
    const me = acct(body.owner);
    if (!me.key || me.number !== body.number || !C.readAllowed(svc.privateKey, me.key, body, eph)) return { error: { code: 'key', message: 'Open the private history with this wallet first.' } };
    if (Math.abs(body.time - now()) > 120) return { error: { code: 'time', message: 'The clock of this device is wrong by more than 2 minutes.' } };
    if (body.method === 'history') {
      const from = body.before === undefined ? me.entries : me.entries.filter((e) => e.n < body.before);
      const page = from.slice(0, body.limit);
      return { items: page.map((e) => ({ n: e.n, number: me.number, box: e.raw || C.sealEntry(me.key, e.entry) })), next: from.length > page.length ? page.at(-1).n : null };
    }
    const blind = hex32();
    const salt = hex32();
    const owed = String(me.balance);
    const leaf = C.balanceLeaf(salt, C.accountId(body.owner, blind), owed);
    const other = hex32();
    const st = { root: C.balanceNode(leaf, other), owed, held: owed, block: 630000, at: now() - 240 };
    const rest = { v: 1, chainId: ID, at: st.at, order: C.statementHash({ ...st, chainId: ID }), rest: hex32(), lines: hex32() };
    const statement = { ...st, receipt: { ...rest, signatures: await signed(C.headHash(rest)) } };
    const proof = { blind, salt, amount: owed, index: 0, path: [other] };
    const b = { owner: body.owner, balance: String(me.balance), nonce: me.nonce, state: faults.state, open: me.out || [], today: { orders: 98, recipients: 997, withdrawals: 20, withdraw: '5000000000000000000000' }, statement, proof };
    return faults.balance ? faults.balance(b) : b;
  }

  // one JSON-RPC call; returns undefined for a method that is not of the private service
  async function rpc({ method, params = [] }) {
    if (method === 'oys_privateInfo') {
      const i = { chainId: ID, vault: C.VAULT, state: faults.state, serviceKey: { key: svc.publicKey, signatures: keySignatures }, limits: { minAmount: '10000000000000000', maxRecipients: 200, withdrawFee: '1000000000000000', maxValid: 900 }, confirmations: 20 };
      return { result: faults.info ? faults.info(i) : i };
    }
    if (!['oys_sendPrivateTransaction', 'oys_getPrivateBalance', 'oys_getPrivateTransactions'].includes(method)) return undefined;
    if (faults.silent > 0) { faults.silent--; if (faults.silentAfter) { const o = C.openBox(svc.privateKey, params[0], 'request'); if (o.value.method === 'order') await order(o.value); } throw new Error('silent'); }
    let o;
    try { o = C.openBox(svc.privateKey, params[0], 'request'); } catch { return { error: { code: -32602, message: 'not a valid box' } }; }
    const body = o.value;
    calls.push({ rpc: method, box: params[0], body });
    const want = { order: 'oys_sendPrivateTransaction', register: 'oys_sendPrivateTransaction', balance: 'oys_getPrivateBalance', history: 'oys_getPrivateTransactions' }[body.method];
    if (want !== method) return { error: { code: -32602, message: 'not a valid box' } };
    const out = body.method === 'order' ? await order(body) : body.method === 'register' ? await register(body) : await reading(body, o.eph);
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
    rpc, fetchImpl, calls, faults, deposit, acct, taken, signed, step, give,
    rotate: async (who) => { svc = C.boxKeyPair(); keySignatures = await signed(C.serviceKeyHash(ID, svc.publicKey), who); },
  };
  return api;
}
