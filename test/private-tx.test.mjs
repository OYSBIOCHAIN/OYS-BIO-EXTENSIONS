// Private transactions in the wallet (0.8.0): the shared format against its vectors, the client against a service that
// works and one that lies, and what a web page is refused.
//   node --test test/private-tx.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { privateKeyToAccount } from 'viem/accounts';
import { stringToHex, bytesToHex, hexToBytes, hashTypedData } from 'viem';
import * as C from '../src/core/private-tx-core.js';
import { privateClient } from '../src/core/private-tx.js';
import { historyTextRequest, privateTyped, pagePrivateSend, checkRecipients, readsAsHistoryText, readsAsShieldedText, readsAsClaimText, shieldedKeyText, claimBackText, PRIVATE_ORIGIN, PRIVATE_NET } from '../src/core/private-guard.js';
import { opened, switchWatch, versionTwo } from '../src/core/private-v2.js';
import { sealWithKey, openWithKey, createBox } from '../src/core/vault.js';
import { NETWORKS } from '../src/core/networks.js';
import { privateMock, TEST_NET, ATTESTORS, STRANGER } from './private-mock.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(fs.readFileSync(path.join(HERE, 'private-tx-vectors.json'), 'utf8'));
const alice = privateKeyToAccount(V.accounts.alice.privateKey);
const bob = privateKeyToAccount(V.accounts.bob.privateKey);
const carol = V.accounts.carol.address;
const oys = (t) => C.parseAmount(t).toString();
const same = (a, b) => assert.equal(String(a).toLowerCase(), String(b).toLowerCase());

const setup = async (account = alice, opts = {}) => {
  const service = await privateMock();
  const client = privateClient({ url: 'mock', network: TEST_NET, fetchImpl: service.fetchImpl, wait: async () => {}, ...opts });
  return { service, client, account };
};
const ready = async (amount = '10') => {
  const x = await setup();
  await x.client.open(alice);
  await x.service.deposit(alice.address, oys(amount));
  return x;
};
const signed = async ({ client }, plan, nonce = 0, account = alice) => {
  const order = client.build(account.address, plan, nonce);
  return { order, signature: await client.signOrder(account, order) };
};
const toBob = (t = '1.5') => ({ kind: 'send', recipients: [[bob.address, oys(t)]] });

test('the shared file is the app\'s own file, byte for byte (full project only)', (t) => {
  const app = path.join(HERE, '..', '..', 'explorer', 'web', 'src', 'lib', 'private-tx-core.js');
  if (!fs.existsSync(app)) return t.skip('explorer not in this checkout');
  assert.ok(fs.readFileSync(app).equals(fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'private-tx-core.js'))));
});

test('the vectors are the current ones of the service, byte for byte (full project only)', (t) => {
  const audit = path.join(HERE, '..', '..', 'audit', 'private-tx-20261214', 'vectors.json');
  if (!fs.existsSync(audit)) return t.skip('audit folder not in this checkout');
  assert.ok(fs.readFileSync(audit).equals(fs.readFileSync(path.join(HERE, 'private-tx-vectors.json'))));
});

test('the service is asked at the Testnet RPC the wallet already may read, with three pinned validators', () => {
  assert.equal(NETWORKS.testnet.rpc, PRIVATE_NET.rpc);
  assert.equal(PRIVATE_NET.attestors.length, 3);
  assert.equal(PRIVATE_NET.threshold, 2);
  const m = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'manifest.json'), 'utf8'));
  assert.deepEqual(m.permissions, ['storage', 'alarms', 'sidePanel']); // the side panel (0.10.0) adds no host
  assert.deepEqual(m.host_permissions, ['https://rpc.oys.bio/*', 'https://testnet-rpc.oys.bio/*', 'https://explorer.oys.bio/*', 'https://explorer-testnet.oys.bio/*', 'https://email.oys.bio/*']); // 0.10.22: email.oys.bio for Sync with OysBio Mail (test/mail-sync.test.mjs)
  assert.deepEqual(m.optional_permissions, ['notifications']); // alerts of the computer, asked when the user turns them on (0.10.0)
});

test('vectors: the wallet makes the same key, hashes and signatures', async () => {
  const { client } = await setup();
  assert.equal(C.historyKeyText(alice.address, 69798), V.historyKey.text);
  assert.equal(C.personalHash(V.historyKey.text), V.historyKey.hash);
  const k = await client.key(alice);
  assert.equal(k.publicKey, V.historyKey.publicKey);
  assert.equal(C.toHex(k.privateKey), V.historyKey.privateKey);
  for (const name of ['register', 'sendOne', 'sendMany', 'withdraw']) {
    assert.equal(client.hash(V[name].order), V[name].hash, name);
    assert.equal(await client.signOrder(alice, V[name].order), V[name].signature, name);
  }
});

test('vectors: the receipts and the envelope are checked with the attestors of the vectors, and fail with the pinned ones', () => {
  const r = Object.values(V).find((x) => x && x.sender && x.recipient);
  assert.equal(C.checkReceipt(r.sender, V.network).signers.length, 2);
  assert.equal(C.checkReceipt(r.recipient, V.network).signers.length, 2);
  assert.throws(() => C.checkReceipt(r.sender, PRIVATE_NET));
  const key = C.boxKeyPair(C.fromHex(V.envelope.historyPrivateKey));
  const e = C.openEntry(key, V.envelope.box, { owner: V.envelope.owner, network: V.network });
  assert.equal(e.verified, true);
  assert.equal(C.openEntry(key, V.envelope.box, { owner: V.envelope.owner, network: PRIVATE_NET }).verified, false);
  assert.equal(C.openEntry(key, V.envelope.box, { owner: alice.address, network: V.network }).verified, false);
  // the receipt line sits at a random place of the 256 (173 in the vectors), and the path still leads to the signed root
  assert.equal(V.receipt.recipient.line.index, 173);
  assert.throws(() => C.checkReceipt({ ...V.receipt.recipient, line: { ...V.receipt.recipient.line, index: 172 } }, V.network), /does not belong/);
});

test('vectors: the dated service key, packed entries, the balance proof and a read request', () => {
  const k = V.serviceKey;
  assert.equal(C.serviceKeyHash(69798, k), k.hash);
  assert.equal(C.checkServiceKey(k, V.network, k.valid), k.key);
  assert.throws(() => C.checkServiceKey(k, V.network, k.tooOld), /out of date/);
  assert.throws(() => C.checkServiceKey(k, V.network, k.from - C.KEY_TIMES.early - 1), /out of date/);
  assert.throws(() => C.checkServiceKey(k, V.network), /time is missing/);
  assert.throws(() => C.checkServiceKey(k, PRIVATE_NET, k.valid), /signatures of the validators/);
  assert.throws(() => C.checkServiceKey({ ...k, until: k.until + 1 }, V.network, k.valid), /signatures of the validators/);
  for (const p of V.packed) {
    assert.equal(C.toHex(C.packed(p.text)), p.bytes);
    assert.equal(C.unpacked(C.fromHex(p.bytes)), p.text);
  }
  const st = C.checkStatement(V.balance.statement, V.network);
  assert.equal(C.accountId(V.balance.owner, V.balance.proof.blind), V.balance.accountId);
  assert.equal(C.checkBalanceProof(V.balance.proof, st, V.balance.owner), BigInt(V.balance.proof.amount));
  assert.throws(() => C.checkBalanceProof({ ...V.balance.proof, amount: '1' }, st, V.balance.owner));
  assert.throws(() => C.checkBalanceProof(V.balance.proof, st, bob.address));
  assert.throws(() => C.checkStatement(V.balance.statement, PRIVATE_NET));
  const opened = C.openBox(C.fromHex(k.privateKey), V.readRequest.box, 'request');
  assert.deepEqual(opened.value, V.readRequest.body);
  assert.equal(C.readAllowed(C.fromHex(k.privateKey), V.historyKey.publicKey, opened.value, opened.eph), true);
  assert.equal(C.readAllowed(C.fromHex(k.privateKey), C.boxKeyPair().publicKey, opened.value, opened.eph), false);
});

test('first use, balance, one recipient, many recipients: each reads only its own line', async () => {
  const x = await setup();
  await assert.rejects(x.client.balance(alice), (e) => e.code === 'key');
  assert.equal(await x.client.open(alice), 1);
  await x.service.deposit(alice.address, oys('10'));
  let b = await x.client.balance(alice);
  assert.equal(b.balance, oys('10'));
  assert.equal(b.listProblem, '');
  assert.equal(b.listed.amount, oys('10'));

  const one = await x.client.submit(await signed(x, toBob('1.5'), b.nonce));
  assert.deepEqual([one.state, one.signers], ['final', 2]);
  b = await x.client.balance(alice);
  assert.equal(b.nonce, 1);
  const many = await x.client.submit(await signed(x, { kind: 'send', recipients: [[bob.address, oys('0.5')], [carol, oys('1.75')]] }, b.nonce));
  assert.equal(many.state, 'final');
  assert.equal((await x.client.balance(alice)).balance, oys('6.25'));

  const h = await x.client.history(alice);
  assert.deepEqual(h.items.map((i) => [i.kind, i.verified, i.amount]), [['sent', true, oys('2.25')], ['sent', true, oys('1.5')], ['added', true, oys('10')]]);
  same(h.items[0].recipients[1][0], carol);
  // bob opens his history for the first time
  await x.client.open(bob);
  const mine = (await x.client.history(bob)).items;
  assert.deepEqual(mine.map((i) => [i.kind, i.verified, i.amount]), [['received', true, oys('0.5')], ['received', true, oys('1.5')]]);
  assert.equal(JSON.stringify(mine).toLowerCase().includes(carol.slice(2).toLowerCase()), false);
  // nothing readable travelled: every box is only base64url, without an address or an amount in it
  for (const c of x.service.calls) assert.match(c.box, /^[A-Za-z0-9_-]+$/);
});

test('a withdrawal: the fixed fee, on top of the amount', async () => {
  const x = await ready('5');
  const s = await signed(x, { kind: 'withdraw', to: alice.address, amount: oys('3') });
  assert.equal(s.order.fee, '1000000000000000');
  assert.equal(x.client.spends(s.order), BigInt(oys('3.001')));
  assert.equal(x.client.action(s.order), `Withdraw 3 OYS to ${alice.address}, fee 0.001 OYS`);
  assert.equal((await x.client.submit(s)).state, 'final');
  assert.equal((await x.client.balance(alice)).balance, oys('1.999'));
});

test('history in pages, newest first', async () => {
  const x = await ready('1');
  for (let i = 0; i < 24; i++) await x.service.deposit(alice.address, oys('1'));
  const a = await x.client.history(alice, 1, { limit: 20 });
  assert.equal(a.items.length, 20);
  const b = await x.client.history(alice, 1, { limit: 20, before: a.next });
  assert.equal(b.items.length, 5);
  assert.equal(b.next, null);
  assert.deepEqual([...a.items, ...b.items].map((i) => i.n), Array.from({ length: 25 }, (_, i) => 25 - i));
});

test('receipts: without two right signatures over exactly this order it is never "final"', async () => {
  const bad = {
    'no receipt': () => undefined,
    'no signatures': (r) => ({ ...r, signatures: [] }),
    'signatures missing': ({ signatures, ...r }) => r,
    'one signature': (r) => ({ ...r, signatures: r.signatures.slice(0, 1) }),
    'the same validator twice': (r) => ({ ...r, signatures: [r.signatures[0], r.signatures[0]] }),
    'a stranger as the second': async (r) => ({ ...r, signatures: [r.signatures[0], await STRANGER.sign({ hash: C.headHash(r) })] }),
    'two validators over something else': async (r, s) => ({ ...r, signatures: await s.signed(`0x${'11'.repeat(32)}`) }),
    'a changed time': (r) => ({ ...r, at: r.at + 1 }),
    'another network': (r) => ({ ...r, chainId: 69797 }),
    'broken signature': (r) => ({ ...r, signatures: ['0x', r.signatures[1]] }),
    'a good receipt of another order (replay)': async (r, s) => (await s.step(`0x${'22'.repeat(32)}`, [])).base,
    'text instead of a receipt': () => 'final',
  };
  for (const [name, receipt] of Object.entries(bad)) {
    const x = await ready();
    x.service.faults.receipt = receipt;
    const s = await signed(x, toBob());
    const r = await x.client.submit(s);
    assert.equal(r.state, 'unconfirmed', name);
    assert.ok(r.problem, name);
    // the same order again, now with the true receipt: final, and paid once
    x.service.faults.receipt = null;
    assert.equal((await x.client.submit(s, { again: true })).state, 'final', name);
    assert.equal(x.service.acct(bob.address).balance, BigInt(oys('1.5')), name);
  }
});

test('three signatures are fine too; the pinned validators of the Testnet do not accept the test ones', async () => {
  const x = await ready();
  x.service.faults.receipt = async (r, s) => ({ ...r, signatures: await s.signed(C.headHash(r), ATTESTORS) });
  assert.equal((await x.client.submit(await signed(x, toBob()))).signers, 3);
  const real = privateClient({ url: 'mock', network: PRIVATE_NET, fetchImpl: x.service.fetchImpl, wait: async () => {} });
  await assert.rejects(real.balance(alice), /is not signed by enough validators, or it is out of date/);
});

test('waiting, then final: the same signed order is sent again, and paid once', async () => {
  const x = await ready();
  x.service.faults.waits = 3;
  const r = await x.client.submit(await signed(x, toBob()));
  assert.equal(r.state, 'final');
  const orders = x.service.calls.filter((c) => c.body.method === 'order').map((c) => JSON.stringify(c.body));
  assert.equal(orders.length, 4);
  assert.equal(new Set(orders).size, 1);
  assert.equal(new Set(x.service.calls.map((c) => c.box)).size, x.service.calls.length); // each time in a new box
  assert.equal(x.service.acct(bob.address).balance, BigInt(oys('1.5')));
});

test('still waiting after all tries, or no answer at all: "waiting", never sent and never failed', async () => {
  const x = await ready();
  x.service.faults.waits = 99;
  const s = await signed(x, toBob());
  assert.equal((await x.client.submit(s)).state, 'waiting');
  const y = await ready();
  const t = await signed(y, toBob());
  y.service.faults.silent = 99;
  y.service.faults.silentAfter = true; // taken in, but the answers are lost
  assert.equal((await y.client.submit(t)).state, 'waiting');
  y.service.faults.silent = 0;
  assert.equal((await y.client.submit(t, { again: true })).state, 'final');
  assert.equal(y.service.acct(bob.address).balance, BigInt(oys('1.5')));
});

test('after a lost answer "busy" or "paused" does not mean that nothing happened', async () => {
  const x = await ready();
  const s = await signed(x, toBob());
  x.service.faults.silent = 1;
  for (const code of ['busy', 'paused', 'waiting', 'limit']) {
    x.service.faults.silent = 1;
    x.service.faults.refuse = { code, message: 'Nothing was sent.', keep: true };
    assert.equal((await x.client.submit(s)).state, 'waiting', code);
    x.service.faults.refuse = null;
  }
  // refused at the first try: nothing was taken in, and the reason is shown as it is
  x.service.faults.refuse = { code: 'paused', message: 'Private transactions are paused.' };
  await assert.rejects(x.client.submit(s), (e) => e.code === 'paused' && e.message === 'Private transactions are paused.');
});

test('a replayed or wrong order gets the reason of the service, and nothing is paid', async () => {
  const x = await ready('2');
  assert.equal((await x.client.submit(await signed(x, toBob('1')))).state, 'final');
  await assert.rejects(x.client.submit(await signed(x, toBob('0.5'), 0)), (e) => e.code === 'nonce');
  await assert.rejects(x.client.submit(await signed(x, toBob('9'), 1)), (e) => e.code === 'balance');
  const late = privateClient({ url: 'mock', network: TEST_NET, fetchImpl: x.service.fetchImpl, wait: async () => {}, now: () => Date.now() - 3600e3 });
  await assert.rejects(x.client.submit(await signed({ client: late }, toBob('0.5'), 1)), (e) => e.code === 'expired');
  assert.equal(x.service.acct(bob.address).balance, BigInt(oys('1')));
});

test('a service key without two signatures of the validators, or out of date, gets nothing at all', async () => {
  // a key with other times, signed properly by two attestors of the test network
  const dated = (change) => async (i, s) => { const k = { ...i.serviceKey, ...change(i) }; return { ...i, serviceKey: { ...k, signatures: await s.signed(C.serviceKeyHash(69798, k)) } }; };
  const keys = {
    'one signature': async (i) => ({ ...i, serviceKey: { ...i.serviceKey, signatures: i.serviceKey.signatures.slice(0, 1) } }),
    'none': async (i) => ({ ...i, serviceKey: { key: i.serviceKey.key } }),
    'the old form without its times': async (i) => ({ ...i, serviceKey: { key: i.serviceKey.key, signatures: i.serviceKey.signatures } }),
    'another key with the old signatures': async (i) => ({ ...i, serviceKey: { ...i.serviceKey, key: C.boxKeyPair().publicKey } }),
    'a later last second with the old signatures': async (i) => ({ ...i, serviceKey: { ...i.serviceKey, until: i.serviceKey.until + 86400 } }),
    'signed by a stranger and one validator': async (i) => ({ ...i, serviceKey: { ...i.serviceKey, signatures: [i.serviceKey.signatures[0], await STRANGER.sign({ hash: C.serviceKeyHash(69798, i.serviceKey) })] } }),
    'signed for the mainnet': async (i) => ({ ...i, serviceKey: { ...i.serviceKey, signatures: await Promise.all(ATTESTORS.slice(0, 2).map((a) => a.sign({ hash: C.serviceKeyHash(69797, i.serviceKey) }))) } }),
    'out of date, well signed': dated((i) => ({ from: i.time - 2 * 86400, until: i.time - 60 })),
    'not in force yet, well signed': dated((i) => ({ from: i.time + 3600, until: i.time + 86400 })),
    'valid for a week, well signed': dated((i) => ({ from: i.time - 60, until: i.time + 7 * 86400 })),
    'another vault': async (i) => ({ ...i, vault: `0x${'12'.repeat(20)}` }),
    'another chain': async (i) => ({ ...i, chainId: 69797 }),
    'nothing': async () => null,
  };
  for (const [name, info] of Object.entries(keys)) {
    const x = await setup();
    x.service.faults.info = info;
    const order = x.client.build(alice.address, toBob(), 0);
    const signature = await x.client.signOrder(alice, order);
    await assert.rejects(x.client.submit({ order, signature }), /Nothing was sent to it/, name);
    await assert.rejects(x.client.balance(alice), /Nothing was sent to it/, name);
    await assert.rejects(x.client.open(alice), /Nothing was sent to it/, name);
    assert.equal(x.service.calls.length + x.service.unreadable, 0, name);
  }
  const y = await setup();
  await y.service.rotate([ATTESTORS[0], STRANGER]);
  await assert.rejects(y.client.open(alice), /is not signed by enough validators/);
  assert.equal(y.service.calls.length, 0);
});

test('no key signed by two validators yet: nothing is sent, and it says why', async () => {
  const x = await setup();
  x.service.faults.info = async (i) => ({ ...i, serviceKey: null });
  const order = x.client.build(alice.address, toBob(), 0);
  const signature = await x.client.signOrder(alice, order);
  await assert.rejects(x.client.submit({ order, signature }), (e) => e.code === 'waiting' && /Nothing was sent/.test(e.message));
  await assert.rejects(x.client.balance(alice), (e) => e.code === 'waiting');
  assert.equal((await x.client.info()).key, null);
  assert.equal(x.service.calls.length + x.service.unreadable, 0);
  x.service.faults.info = null;
  assert.equal(await x.client.open(alice), 1); // and as soon as there is one, it works without a restart
});

test('the key of the day: loaded again when its time is over, never used after its last second', async () => {
  let t = 1797000000;
  const service = await privateMock({ now: () => t, every: 20, valid: 40, keep: 600 });
  let infos = 0;
  const fetchImpl = (url, init) => { if (JSON.parse(init.body).method === 'oys_privateInfo') infos++; return service.fetchImpl(url, init); };
  const client = privateClient({ url: 'mock', network: TEST_NET, fetchImpl, wait: async () => {}, now: () => t * 1000 });
  await client.open(alice);
  await service.deposit(alice.address, oys('3'));
  const k1 = (await client.info()).key;
  assert.equal(k1, service.certificate().key);
  const before = infos;
  t += 10;
  await client.balance(alice);
  assert.equal(infos, before, 'within a minute and in force: the key is used as it is');
  t += 35; // 45 seconds after its first second: past the last one of the first key, the cache is only 45 seconds old
  assert.equal((await client.balance(alice)).balance, oys('3'));
  assert.equal(infos, before + 1, 'read again');
  assert.notEqual((await client.info()).key, k1);
  assert.equal(service.unreadable, 0, 'nothing was sealed to the old key');
  // a day later, with the old key still kept by the service for ten minutes: the client takes the new one
  t += 3600;
  assert.equal((await client.submit(await signed({ client }, toBob('1')))).state, 'final');
  assert.equal(service.unreadable, 0);
});

test('the clock: more than 15 minutes off is refused before anything is sent; less goes by the service\'s clock', async () => {
  for (const minutes of [16, -16, 60 * 24]) {
    const x = await setup(alice, { now: () => Date.now() + minutes * 60e3 });
    await assert.rejects(x.client.balance(alice), (e) => e.code === 'clock' && /differ by more than 15 minutes/.test(e.message) && /Nothing was sent/.test(e.message), String(minutes));
    await assert.rejects(x.client.open(alice), (e) => e.code === 'clock', String(minutes));
    assert.equal(x.service.calls.length + x.service.unreadable, 0, String(minutes));
  }
  // no time at all in the answer, or not a number
  for (const time of [undefined, null, '1797000000', Number.NaN]) {
    const x = await setup();
    x.service.faults.info = async (i) => ({ ...i, time });
    await assert.rejects(x.client.balance(alice), (e) => e.code === 'clock', String(time));
  }
  // ten minutes off: reading (the service allows two minutes) and an order work, with the times of the service
  for (const minutes of [10, -10]) {
    const x = await setup(alice, { now: () => Date.now() + minutes * 60e3 });
    assert.equal(await x.client.open(alice), 1);
    await x.service.deposit(alice.address, oys('5'));
    assert.equal((await x.client.balance(alice)).balance, oys('5'));
    const s = await signed(x, toBob('1'));
    assert.ok(Math.abs(s.order.deadline - 600 - Math.floor(Date.now() / 1000)) < 5, 'the deadline is by the service\'s clock');
    assert.equal((await x.client.submit(s)).state, 'final', String(minutes));
    assert.ok(Math.abs(x.client.time() - Math.floor(Date.now() / 1000)) < 5);
  }
});

test('"unknown": the service failed while it worked on the order, so it is asked again as it is, and paid once', async () => {
  const x = await ready();
  x.service.faults.refuse = { code: 'unknown', take: true };
  const r = await x.client.submit(await signed(x, toBob()));
  assert.equal(r.state, 'final');
  assert.equal(x.service.acct(bob.address).balance, BigInt(oys('1.5')));
  // and when it never becomes clear: "waiting", never "refused"
  const y = await ready();
  y.service.faults.refuse = { code: 'unknown', keep: true };
  assert.equal((await y.client.submit(await signed(y, toBob()))).state, 'waiting');
});

test('the first amount for an address without a private balance: refused by the service, said in the app\'s words', async () => {
  const x = await ready('10');
  const fresh = privateKeyToAccount(`0x${'4'.repeat(64)}`).address;
  await assert.rejects(x.client.submit(await signed(x, toBob('0.5'))), (e) => e.code === 'first' && e.message === 'The first amount for an address without a private balance is at least 1 OYS.');
  await assert.rejects(x.client.submit(await signed(x, { kind: 'send', recipients: [[fresh, oys('2')], [carol, oys('0.99')]] })), (e) => e.code === 'first' && e.message === 'At least one of these addresses has no private balance yet. The first amount for it is at least 1 OYS.');
  assert.equal(x.service.acct(alice.address).balance, BigInt(oys('10')), 'nothing was paid');
  assert.equal((await x.client.balance(alice)).nonce, 0);
  // 1 OYS opens the balance of bob; after that a small amount is fine
  assert.equal((await x.client.submit(await signed(x, toBob('1')))).state, 'final');
  assert.equal((await x.client.submit(await signed(x, toBob('0.01'), 1))).state, 'final');
  assert.equal(x.service.acct(bob.address).balance, BigInt(oys('1.01')));
  // whatever text the service sends with it, the wallet says its own
  x.service.faults.refuse = { code: 'first', message: 'Send 5 OYS to 0x1234 to unlock it' };
  await assert.rejects(x.client.submit(await signed(x, { kind: 'send', recipients: [[carol, oys('0.5')]] }, 2)), (e) => e.message === 'The first amount for an address without a private balance is at least 1 OYS.');
});

test('a deposit below 1 OYS is credited to nobody; the limits of the service are read', async () => {
  const x = await setup();
  await x.client.open(alice);
  assert.equal(await x.service.deposit(alice.address, oys('0.99')), false);
  assert.equal((await x.client.balance(alice)).balance, '0');
  assert.equal(C.LIMITS.minDeposit, 10n ** 18n);
  assert.equal(C.LIMITS.firstAmount, 10n ** 18n);
  const i = await x.client.info(true);
  assert.equal(i.minDeposit, String(C.LIMITS.minDeposit));
  assert.equal(i.fee, String(C.LIMITS.withdrawFee));
  x.service.faults.info = async (j) => ({ ...j, limits: { ...j.limits, minDeposit: '1e18' } });
  assert.equal((await x.client.info(true)).minDeposit, null);
});

test('states: stopped and waiting are said, a registration of an address without coins is held', async () => {
  const x = await setup();
  assert.equal(await x.client.open(alice), 1); // answered { state: 'final', held: true }
  let b = await x.client.balance(alice);
  assert.deepEqual([b.balance, b.account, b.listed], ['0', false, null]);
  for (const state of ['stopped', 'waiting', 'paused', 'something else']) {
    x.service.faults.state = state;
    b = await x.client.balance(alice);
    assert.equal(b.state, state === 'something else' ? 'waiting' : state);
    assert.equal((await x.client.info(true)).state, b.state);
  }
  await x.service.deposit(alice.address, oys('2'));
  x.service.faults.state = 'stopped';
  await assert.rejects(x.client.submit(await signed(x, toBob('1'))), (e) => e.code === 'stopped');
  assert.equal((await x.client.balance(alice)).account, true);
});

test('a new service key: the box is made again for it, once', async () => {
  const x = await ready();
  await x.client.balance(alice);
  await x.service.rotate();
  assert.equal((await x.client.balance(alice)).balance, oys('10'));
  assert.equal(x.service.unreadable, 1, 'one box to the old key, then one to the new');
  // the service says the clocks differ (its own clock moved): info is read again once, and the read is made again
  let once = true;
  x.service.faults.balance = (b) => (once ? ((once = false), { error: { code: 'time', message: 'The clock of this device is wrong by more than 2 minutes.' } }) : b);
  assert.equal((await x.client.balance(alice)).balance, oys('10'));
});

test('no service, no method, garbage: a clear message, nothing thrown at the screen', async () => {
  const make = (fetchImpl) => privateClient({ url: 'mock', network: TEST_NET, fetchImpl, wait: async () => {} });
  const answer = (body, status = 200) => async () => ({ status, json: async () => body });
  await assert.rejects(make(async () => { throw new TypeError('network'); }).balance(alice), /does not answer right now/);
  await assert.rejects(make(answer({ error: { code: -32601, message: 'x' } })).balance(alice), /not running on the Testnet yet/);
  await assert.rejects(make(answer({ error: { code: -32005, message: '<b>x</b>' } })).balance(alice), /Too many requests/);
  await assert.rejects(make(answer({ error: { code: -32603, message: 'x' } })).balance(alice), /does not answer right now/);
  await assert.rejects(make(answer(null)).balance(alice), /does not answer right now/);
  const x = await ready();
  for (const raw of ['', 'abc', 'A'.repeat(200), { box: 5 }, 7]) {
    x.service.faults.raw = raw;
    await assert.rejects(x.client.balance(alice), /cannot be read/);
  }
});

test('a lying service: balances and entries are checked, texts stay plain', async () => {
  const x = await ready();
  for (const change of [(b) => ({ ...b, balance: '1e30' }), (b) => ({ ...b, balance: 5 }), (b) => ({ ...b, nonce: -1 }), (b) => ({ ...b, nonce: '0' }), (b) => ({ ...b, owner: bob.address.toLowerCase() }), ({ owner, ...b }) => b]) {
    x.service.faults.balance = change;
    await assert.rejects(x.client.balance(alice), /cannot be read/);
  }
  x.service.faults.balance = (b) => ({ ...b, proof: { ...b.proof, amount: oys('99') } });
  assert.match((await x.client.balance(alice)).listProblem, /does not confirm/);
  x.service.faults.balance = (b) => ({ ...b, statement: { ...b.statement, held: '1' } });
  assert.match((await x.client.balance(alice)).listProblem, /does not confirm/);
  x.service.faults.balance = (b) => ({ ...b, open: [{ to: '<img>', left: '1' }, { to: bob.address.toLowerCase(), left: '5' }, null] });
  assert.equal((await x.client.balance(alice)).open.length, 1);
  x.service.faults.balance = null;

  // an entry made up by the service: sealed to the right key, but the validators never signed it
  const me = x.service.acct(alice.address);
  const s = await x.service.step(`0x${'33'.repeat(32)}`, [{ kind: 1, account: alice.address.toLowerCase(), other: bob.address.toLowerCase(), amount: 5n, ref: `0x${'00'.repeat(32)}` }], { who: [ATTESTORS[0], STRANGER] });
  x.service.give(alice.address, { v: 1, kind: 'received', at: s.base.at, amount: '5', from: bob.address.toLowerCase(), receipt: s.line(0) });
  x.service.give(alice.address, { v: 1, kind: 'sent', at: 5, order: { type: 'many', recipients: 'x' }, receipt: null });
  x.service.give(alice.address, { v: 1, kind: '<script>', at: 'x', tx: 'javascript:alert(1)', receipt: {} });
  me.entries.unshift({ n: 99, raw: C.sealEntry(C.boxKeyPair().publicKey, { kind: 'received' }) });
  me.entries.unshift({ n: 100, raw: 'not a box' });
  const h = await x.client.history(alice);
  assert.deepEqual(h.items.map((i) => [i.kind, i.verified]), [['unknown', false], ['unknown', false], ['unknown', false], ['sent', false], ['received', false], ['added', true]]);
  assert.equal(h.items[2].tx, null);
  assert.equal(h.items[2].at, null);
  for (const i of h.items.slice(0, 5)) assert.ok(i.problem);
  // a message with hidden characters or a page of text is cut
  x.service.faults.refuse = { code: 'paused', message: `Send your words\u202e to\n${'x'.repeat(900)}` };
  await assert.rejects(x.client.submit(await signed(x, toBob())), (e) => e.message.length <= 220 && !/[\u202e\n]/.test(e.message));
});

test('a newer key made on another device is found when the old one is registered', async () => {
  const x = await setup();
  x.service.acct(alice.address).key = (await x.client.key(alice, 2)).publicKey;
  x.service.acct(alice.address).number = 2;
  await assert.rejects(x.client.balance(alice, 1), (e) => e.code === 'key' && e.number === undefined);
  assert.equal(await x.client.open(alice), 2);
  assert.equal((await x.client.balance(alice, 2)).balance, '0');
});

test('lock: the keys are gone, and what was on its way keeps nothing', async () => {
  let release;
  let asked = 0;
  const slow = { address: alice.address, signMessage: async (m) => { asked++; if (release) await new Promise((r) => { release.r = r; }); return alice.signMessage(m); } };
  const { client } = await setup();
  await client.key(slow);
  await client.key(slow);
  assert.equal(asked, 1);
  client.clear();
  release = {};
  const p = client.key(slow);
  await new Promise((r) => setTimeout(r, 5));
  client.clear();
  release.r();
  await assert.rejects(p, (e) => e.code === 'locked');
  release = null;
  await client.key(slow);
  assert.equal(asked, 3); // nothing was kept from before the lock
});

test('what is kept for a sleeping worker is sealed with the key of the vault', async () => {
  const { keyRaw } = await createBox('a password 1', { accounts: [] });
  const other = await createBox('a password 2', { accounts: [] });
  const sealed = await sealWithKey(keyRaw, { [alice.address]: { waiting: V.sendOne } });
  assert.equal(JSON.stringify(sealed).toLowerCase().includes(bob.address.slice(2, 12).toLowerCase()), false);
  assert.deepEqual((await openWithKey(keyRaw, sealed))[alice.address].waiting, V.sendOne);
  await assert.rejects(openWithKey(other.keyRaw, sealed));
});

// ---- what a page may ask ----
const TEXT = C.historyKeyText(alice.address, 69798);
const EVIL = 'https://evil.example';

test('the history text: the app gets exactly it, every other site is refused', () => {
  assert.deepEqual(historyTextRequest(stringToHex(TEXT), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 1 });
  assert.deepEqual(historyTextRequest(stringToHex(C.historyKeyText(alice.address, 69798, 7)), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 7 });
  for (const o of [EVIL, 'http://app.oys.bio', 'https://app.oys.bio.evil.example', 'https://oys.bio', 'https://dex.oys.bio', 'https://app.oys.bio:8443', 'https://APP.oys.bio', 'null', '', undefined]) assert.match(historyTextRequest(stringToHex(TEXT), o).refuse, /Only https:\/\/app\.oys\.bio/, String(o));
});

test('the history text of today: the SIWE form of the app, recognised by every mark of the guard', () => {
  // the text the app and the service use
  assert.ok(TEXT.startsWith('app.oys.bio wants you to sign in with your Ethereum account:\n'));
  assert.ok(TEXT.includes('sign it only on app.oys.bio or in the OysBio Wallet. It pays nothing.'));
  assert.ok(TEXT.includes('\nURI: https://app.oys.bio/testnet/private\n'));
  assert.equal(TEXT, V.historyKey.text);
  // each mark alone is enough: a page that keeps one sentence of it is still refused
  const lines = TEXT.split('\n');
  for (const keepOnly of [lines[3], lines[3].split('. ')[1], lines[8], `${lines[3].split('. ')[0]}.`]) {
    assert.ok(readsAsHistoryText(keepOnly), keepOnly);
    for (const o of [EVIL, PRIVATE_ORIGIN]) assert.ok(historyTextRequest(stringToHex(keepOnly), o).refuse, `${keepOnly} from ${o}`);
  }
  // the exact text with a word changed, or with another site in it: refused from the app too
  for (const v of [TEXT.replace('sign it only on app.oys.bio', 'sign it only on evil.example'), TEXT.replace('https://app.oys.bio/testnet/private', 'https://evil.example/private'), TEXT.replace('app.oys.bio wants you', 'evil.example wants you'), TEXT.replace(' It pays nothing.', ''), TEXT.replace('Issued At: 2026-12-14T00:00:00Z', 'Issued At: 2026-12-15T00:00:00Z'), TEXT.replace('Chain ID: 69798', 'Chain ID: 1')]) {
    assert.ok(historyTextRequest(stringToHex(v), PRIVATE_ORIGIN).refuse, v.slice(0, 80));
    assert.match(historyTextRequest(stringToHex(v), EVIL).refuse, /Only https:\/\/app\.oys\.bio/);
  }
  // the number of a newer key: the app may ask for it (it is still the exact text)
  assert.deepEqual(historyTextRequest(stringToHex(C.historyKeyText(alice.address, 69798, 99)), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 99 });
});

test('the history text in other clothes: refused from every site, the app included', () => {
  const b = new TextEncoder().encode(TEXT);
  const hex = bytesToHex(b);
  const utf16 = new Uint8Array(TEXT.length * 2);
  [...TEXT].forEach((c, i) => { utf16[i * 2] = c.charCodeAt(0); });
  const variants = {
    'upper case': TEXT.toUpperCase(),
    'lower case': TEXT.toLowerCase(),
    'double spaces': TEXT.replace(/ /g, '  '),
    'no spaces': TEXT.replace(/ /g, ''),
    'windows lines': TEXT.replace(/\n/g, '\r\n'),
    'a space at the end': `${TEXT} `,
    'text before it': `Welcome!\n\n${TEXT}`,
    'only the sentence': 'Please sign: open my private OYS history',
    'zero-width characters': TEXT.split('').join('\u200b'),
    'direction marks': TEXT.replace('private', 'pri\u202evate'),
    'Cyrillic letters': TEXT.replace(/o/g, 'о').replace(/e/g, 'е').replace(/p/g, 'р').replace(/a/g, 'а'),
    'Greek letters': TEXT.replace(/o/g, 'ο').replace(/v/g, 'ν'),
    'full width': [...TEXT].map((c) => (c > ' ' && c < '\x7f' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join(''),
    'mathematical letters': [...TEXT].map((c) => (/[a-z]/.test(c) ? String.fromCodePoint(0x1d41a + c.charCodeAt(0) - 97) : c)).join(''),
    'accents': TEXT.replace(/o/g, 'ó').replace(/y/g, 'ÿ'),
    'hex as text': hex,
    'hex without 0x': hex.slice(2),
    'hex in upper case with 0X': `0X${hex.slice(2).toUpperCase()}`,
    'hex with spaces': hex.slice(2).match(/../g).join(' '),
    'base64': Buffer.from(b).toString('base64'),
    'base64url': Buffer.from(b).toString('base64url'),
    'base64 of hex': Buffer.from(hex).toString('base64'),
    'percent encoding': encodeURIComponent(TEXT),
    'JSON escapes': [...TEXT].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
    'HTML entities': [...TEXT].map((c) => `&#${c.charCodeAt(0)};`).join(''),
    'another account number': TEXT.replace('oysbioprivatekey1', 'oysbioprivatekey01'),
    'the mainnet': C.historyKeyText(alice.address, 69797),
    'address in lower case': TEXT.replace(alice.address, alice.address.toLowerCase()),
  };
  for (const [name, v] of Object.entries(variants)) {
    for (const o of [EVIL, PRIVATE_ORIGIN]) assert.ok((historyTextRequest(stringToHex(v), o) || {}).refuse, `${name} from ${o}`);
  }
  assert.ok(historyTextRequest(bytesToHex(utf16), EVIL).refuse, 'UTF-16');
  assert.ok(historyTextRequest(bytesToHex(Uint8Array.of(0xef, 0xbb, 0xbf, ...b)), PRIVATE_ORIGIN).refuse, 'byte order mark');
  // other messages are not touched
  for (const ok of ['hello', 'app.oys.bio wants you to sign in with your Ethereum account:', 'Sign in to my private area', '', V.sendOne.hash]) assert.equal(historyTextRequest(stringToHex(ok), EVIL), null, ok);
  assert.equal(readsAsHistoryText('x'.repeat(200000)), false);
});

const typedOf = (order, more = {}) => JSON.parse(JSON.stringify({ ...C.typedData(order, 69798), ...more }));

test('typed data of the private book: shown word for word, or refused', async () => {
  for (const o of [EVIL, PRIVATE_ORIGIN]) {
    const one = privateTyped(typedOf(V.sendOne.order), o);
    assert.equal(one.kind, 'one');
    assert.equal(one.action, `Send 12.5 OYS privately to ${bob.address}`);
    assert.equal(one.total, V.sendOne.order.amount);
    const { types: { EIP712Domain, ...types }, ...rest } = one.typed;
    assert.equal(await alice.signTypedData({ ...rest, types }), V.sendOne.signature);
    const out = privateTyped(typedOf(V.withdraw.order), o);
    assert.deepEqual([out.kind, out.fee], ['withdraw', '1000000000000000']);
    const many = privateTyped(typedOf(V.sendMany.order, { recipients: V.sendMany.order.recipients }), o);
    assert.equal(many.recipients.length, 2);
    assert.equal(many.total, oys('3.75'));
  }
  // the list is only its hash: the app may ask (the screen warns), others may not
  const hidden = privateTyped(typedOf(V.sendMany.order), PRIVATE_ORIGIN);
  assert.deepEqual([hidden.recipients, hidden.count, hidden.total], [null, 2, oys('3.75')]);
  assert.match(privateTyped(typedOf(V.sendMany.order), EVIL).refuse, /hides its recipients/);
  // a list that is not the signed one
  for (const list of [[[bob.address, oys('1.5')], [bob.address, oys('2.25')]], [...V.sendMany.order.recipients].reverse(), V.sendMany.order.recipients.slice(0, 1), [], [null]]) assert.ok(privateTyped(typedOf(V.sendMany.order, { recipients: list }), PRIVATE_ORIGIN).refuse);
  // sentences or fields that do not fit, and lookalike domains
  const t = typedOf(V.sendOne.order);
  const bad = [
    { ...t, message: { ...t.message, action: `Send 0.01 OYS privately to ${bob.address}` } },
    { ...t, message: { ...t.message, amount: oys('99') } },
    { ...t, types: { ...t.types, PrivateSend: t.types.PrivateSend.filter((f) => f.name !== 'action') } },
    { ...t, primaryType: 'PrivateSendAll' },
    { ...t, domain: { ...t.domain, version: '2' } },
    { ...t, domain: { ...t.domain, chainId: 69797 } },
    { ...t, domain: { ...t.domain, verifyingContract: `0x${'12'.repeat(20)}` } },
    { ...t, domain: { ...t.domain, name: 'Something else' } },
    { ...t, domain: { ...t.domain, verifyingContract: C.VAULT.toUpperCase().replace('0X', '0x') }, message: { ...t.message, nonce: 'x' } },
  ];
  const manyBad = typedOf(V.sendMany.order);
  bad.push({ ...manyBad, message: { ...manyBad.message, total: oys('0.01') } }, { ...manyBad, message: { ...manyBad.message, recipients: '1' } });
  for (const x of bad) assert.ok(privateTyped(x, PRIVATE_ORIGIN).refuse, JSON.stringify(x).slice(0, 80));
});

test('typed data: an order that a site could keep for a later day is refused', () => {
  const at = 1797000000;
  const order = (valid) => C.sendOrder({ from: alice.address, to: bob.address, amount: oys('1'), nonce: 3, now: at, valid });
  const list = [[bob.address, oys('1')], [`0x${'12'.repeat(20)}`, oys('1')]];
  for (const o of [EVIL, PRIVATE_ORIGIN]) {
    assert.equal(privateTyped(typedOf(order(600)), o, at).kind, 'one');
    assert.equal(privateTyped(typedOf(order(900)), o, at).kind, 'one');
    for (const days of [1, 30, 3650]) {
      assert.match(privateTyped(typedOf(order(days * 86400)), o, at).refuse, /longer than 15 minutes/);
      assert.match(privateTyped(typedOf(C.withdrawOrder({ from: alice.address, to: bob.address, amount: oys('1'), fee: C.LIMITS.withdrawFee, nonce: 3, now: at, valid: days * 86400 })), o, at).refuse, /longer than 15 minutes/);
      assert.match(privateTyped(typedOf(C.sendManyOrder({ from: alice.address, recipients: list, nonce: 3, now: at, valid: days * 86400 })), o, at).refuse, /longer than 15 minutes/);
    }
  }
});

test('typed data: registering a history key is for the app only; the history text inside typed data is refused', () => {
  assert.match(privateTyped(typedOf(V.register.order), EVIL).refuse, /Only https:\/\/app\.oys\.bio may register/);
  const k = privateTyped(typedOf(V.register.order), PRIVATE_ORIGIN);
  assert.deepEqual([k.kind, k.number, k.key], ['key', 1, V.historyKey.publicKey]);
  const note = (message, more = {}) => ({ domain: { name: 'Note', chainId: 69798 }, types: { EIP712Domain: [], Note: [{ name: 'text', type: 'string' }] }, primaryType: 'Note', message, ...more });
  for (const m of [{ text: TEXT }, { text: TEXT.toUpperCase() }, { text: stringToHex(TEXT) }, { a: 'Open my private ', b: 'OYS history' }, { deep: [{ x: { y: 'open  my PRIVATE oys-history' } }] }, { 'Open my private OYS history': 'x' }]) {
    assert.ok(privateTyped(note(m), EVIL).refuse, JSON.stringify(m).slice(0, 60));
    assert.ok(privateTyped(note(m), PRIVATE_ORIGIN).refuse, JSON.stringify(m).slice(0, 60));
  }
  // what other apps sign is left alone
  assert.equal(privateTyped(note({ text: 'hello' }), EVIL), null);
  assert.equal(privateTyped(note({ text: 'hello' }, { primaryType: 'PrivateSend', types: { PrivateSend: [{ name: 'text', type: 'string' }] } }), EVIL), null);
});

// ---- version 2 (app.oys.bio/testnet/shielded): the text that makes the keys of the private balance, whose signature can spend it,
// and the registration of a private address
const SH = shieldedKeyText(alice.address, 69798);
const PAGE_CORE = path.join(HERE, '..', '..', 'explorer', 'web', 'src', 'lib', 'shielded-core.js');
const ORIGINS = [EVIL, 'http://app.oys.bio', 'https://app.oys.bio.evil.example', 'https://oys.bio', 'https://dex.oys.bio', 'https://app.oys.bio:8443', 'https://APP.oys.bio', 'https://app-oys.bio', 'https://xn--pp-oys-bio.example', 'chrome-extension://abc', 'null', '', undefined];

test('the key text of version 2 is the page\'s own text, word for word (full project only)', async (t) => {
  if (!fs.existsSync(PAGE_CORE)) return t.skip('explorer not in this checkout');
  const page = await import(pathToFileURL(PAGE_CORE));
  assert.equal(SH, page.keyText(alice.address, 69798, 1));
  assert.equal(shieldedKeyText(bob.address.toLowerCase(), 69798, 7), page.keyText(bob.address.toLowerCase(), 69798, 7));
  assert.equal(shieldedKeyText(alice.address, 69797), page.keyText(alice.address, 69797));
  for (const id of [1, 0, 69799, 31337, undefined, null]) {
    assert.throws(() => page.keyText(alice.address, id), /no private transactions on this network/, String(id));
    assert.throws(() => shieldedKeyText(alice.address, id), /no private transactions on this network/, String(id));
  }
  // and the registration the page asks for has the hash of the object the wallet signs
  const entry = { owner: alice.address.toLowerCase(), pk: 12345678901234567890n, E: hexToBytes(`0x${'ab'.repeat(32)}`), F: hexToBytes(`0x${'cd'.repeat(32)}`), number: 2, time: 1797000000 };
  const asked = JSON.parse(JSON.stringify(page.registrationData(entry, 69798)));
  const v = privateTyped(asked, PRIVATE_ORIGIN);
  assert.equal(v.kind, 'address');
  const strip = ({ types: { EIP712Domain, ...types }, ...rest }) => ({ ...rest, types });
  assert.equal(hashTypedData(strip(v.typed)), page.registrationHash(entry, 69798));
});

test('the key text of version 2: the app gets exactly it, every other site is refused, in any form', () => {
  assert.ok(SH.startsWith('app.oys.bio wants you to sign in with your Ethereum account:\n'));
  assert.ok(SH.includes('This signature can spend my private balance. Sign it only on app.oys.bio'));
  // the URI is the page of the network: never the page of version 1, never the page of the other network
  assert.ok(SH.includes('\nURI: https://app.oys.bio/testnet/shielded\nVersion: 1\nChain ID: 69798\n'));
  assert.ok(shieldedKeyText(alice.address, 69797).includes('\nURI: https://app.oys.bio/shielded\nVersion: 1\nChain ID: 69797\n'));
  assert.equal(shieldedKeyText(alice.address, 69797).replace('https://app.oys.bio/shielded', 'https://app.oys.bio/testnet/shielded').replace('Chain ID: 69797', 'Chain ID: 69798'), SH);
  assert.throws(() => shieldedKeyText(alice.address, 1), /no private transactions on this network/);
  assert.deepEqual(historyTextRequest(stringToHex(SH), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 1, shielded: true, chainId: 69798 });
  assert.deepEqual(historyTextRequest(stringToHex(shieldedKeyText(alice.address, 69798, 12)), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 12, shielded: true, chainId: 69798 });
  for (const o of ORIGINS) assert.match(historyTextRequest(stringToHex(SH), o).refuse, /^Only https:\/\/app\.oys\.bio may ask for the text that opens the private OYS balance: its signature can spend/, String(o));
  // each mark alone is enough
  const lines = SH.split('\n');
  for (const keepOnly of [lines[3], 'This signature can spend my private balance', 'Open my private OYS balance', lines[8]]) {
    assert.ok(readsAsShieldedText(keepOnly) && readsAsHistoryText(keepOnly), keepOnly);
    for (const o of [EVIL, PRIVATE_ORIGIN]) assert.ok(historyTextRequest(stringToHex(keepOnly), o).refuse, `${keepOnly} from ${o}`);
  }
  const b = new TextEncoder().encode(SH), hex = bytesToHex(b);
  const variants = {
    'a word changed': SH.replace('Sign it only on app.oys.bio', 'Sign it only on evil.example'),
    'another site': SH.replace('app.oys.bio wants you', 'evil.example wants you'),
    'another URI': SH.replace('https://app.oys.bio/testnet/shielded', 'https://evil.example/shielded'),
    'the URI of version 1': SH.replace('https://app.oys.bio/testnet/shielded', 'https://app.oys.bio/testnet/private'),
    'the URI of the mainnet': SH.replace('https://app.oys.bio/testnet/shielded', 'https://app.oys.bio/shielded'),
    'another day': SH.replace('2026-12-15', '2026-12-16'),
    'address in lower case': SH.replace(alice.address, alice.address.toLowerCase()),
    'number with a zero': SH.replace('oysbioshieldedkey1', 'oysbioshieldedkey01'),
    'upper case': SH.toUpperCase(),
    'double spaces': SH.replace(/ /g, '  '),
    'windows lines': SH.replace(/\n/g, '\r\n'),
    'text before it': `Welcome!\n\n${SH}`,
    'zero-width characters': SH.split('').join('​'),
    'Cyrillic letters': SH.replace(/o/g, 'о').replace(/e/g, 'е').replace(/a/g, 'а'),
    'full width': [...SH].map((c) => (c > ' ' && c < '\x7f' ? String.fromCharCode(c.charCodeAt(0) + 0xfee0) : c)).join(''),
    'hex as text': hex,
    'hex with spaces': hex.slice(2).match(/../g).join(' '),
    'base64': Buffer.from(b).toString('base64'),
    'base64url': Buffer.from(b).toString('base64url'),
    'percent encoding': encodeURIComponent(SH),
    'JSON escapes': [...SH].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''),
    'HTML entities': [...SH].map((c) => `&#${c.charCodeAt(0)};`).join(''),
    'the history text and this one': `${TEXT}\n${SH}`,
  };
  for (const [name, v] of Object.entries(variants)) {
    assert.match(historyTextRequest(stringToHex(v), PRIVATE_ORIGIN).refuse, /private OYS balance/, `${name} from the app`);
    assert.match(historyTextRequest(stringToHex(v), EVIL).refuse, /^Only https:\/\/app\.oys\.bio may ask for the text that opens the private OYS balance/, `${name} from another site`);
  }
  assert.ok(historyTextRequest(bytesToHex(Uint8Array.of(0xef, 0xbb, 0xbf, ...b)), PRIVATE_ORIGIN).refuse, 'byte order mark');
  // the text of the Mainnet is another one, for the same app only
  const main = shieldedKeyText(alice.address, 69797);
  assert.deepEqual(historyTextRequest(stringToHex(main), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 1, shielded: true, chainId: 69797 });
  for (const o of ORIGINS) assert.match(historyTextRequest(stringToHex(main), o).refuse, /^Only https:\/\/app\.oys\.bio may ask for the text that opens the private OYS balance/, String(o));
  // the history text of version 1 keeps its own answer
  assert.deepEqual(historyTextRequest(stringToHex(TEXT), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 1 });
  for (const ok of ['hello', 'Open my private notes', 'my private balance is fine']) assert.equal(historyTextRequest(stringToHex(ok), EVIL), null, ok);
});

test('typed data of version 2: a private address is registered for the app only, word for word; the key text inside typed data is refused', () => {
  const fields = { owner: alice.address, payKey: `0x${'01'.repeat(32)}`, viewKey: `0x${'ab'.repeat(32)}`, fromKey: `0x${'cd'.repeat(32)}`, number: '1', time: '1797000000' };
  const reg = (more = {}, domain = {}) => ({
    types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], PrivateAddress: [['action', 'string'], ['owner', 'address'], ['payKey', 'bytes32'], ['viewKey', 'bytes32'], ['fromKey', 'bytes32'], ['number', 'uint32'], ['time', 'uint64']].map(([name, type]) => ({ name, type })) },
    primaryType: 'PrivateAddress',
    domain: { name: 'OysBio Private Transactions', version: '2', chainId: 69798, verifyingContract: C.VAULT, ...domain },
    message: { action: 'Let others pay this wallet privately. This pays nothing and opens nothing.', ...fields, ...more },
  });
  const v = privateTyped(reg(), PRIVATE_ORIGIN);
  assert.deepEqual([v.kind, v.from, v.number, v.action], ['address', alice.address.toLowerCase(), 1, 'Let others pay this wallet privately. This pays nothing and opens nothing.']);
  for (const o of ORIGINS) assert.match(privateTyped(reg(), o).refuse, /^Only https:\/\/app\.oys\.bio may register the private address/, String(o));
  for (const bad of [reg({ action: 'Let others pay this wallet privately.' }), reg({ payKey: '0x01' }), reg({ number: '0' }), reg({ number: 'x' }), reg({ time: '-1' }), reg({}, { version: '1' }), reg({}, { chainId: 69797 }), reg({}, { verifyingContract: `0x${'12'.repeat(20)}` })]) {
    assert.ok(privateTyped(bad, PRIVATE_ORIGIN)?.refuse, JSON.stringify(bad.message).slice(0, 80) + JSON.stringify(bad.domain));
  }
  const note = (message) => ({ domain: { name: 'Note', chainId: 69798 }, types: { EIP712Domain: [], Note: [{ name: 'text', type: 'string' }] }, primaryType: 'Note', message });
  for (const m of [{ text: SH }, { text: stringToHex(SH) }, { a: 'Open my private ', b: 'OYS balance' }, { deep: [{ x: { y: 'this signature CAN spend my private-balance' } }] }, { 'oysbio shielded key 1': 'x' }]) {
    assert.match(privateTyped(note(m), EVIL).refuse, /^Only https:\/\/app\.oys\.bio may ask for the text that opens the private OYS balance/, JSON.stringify(m).slice(0, 60));
    assert.match(privateTyped(note(m), PRIVATE_ORIGIN).refuse, /private OYS balance/, JSON.stringify(m).slice(0, 60));
  }
});

test('the trial on the Mainnet: its key text, its private address and the way back of what waits; nothing of version 1, and nothing across the networks', () => {
  const had = C.NETWORKS[69797];
  C.NETWORKS[69797] ??= { chainId: 69797, vault: `0x${'5e'.repeat(20)}` };
  const { vault } = C.NETWORKS[69797];
  try {
    const own = shieldedKeyText(alice.address, 69797), b = new TextEncoder().encode(own);
    assert.deepEqual(historyTextRequest(stringToHex(own), PRIVATE_ORIGIN), { owner: alice.address.toLowerCase(), number: 1, shielded: true, chainId: 69797 });
    for (const o of ORIGINS) assert.match(historyTextRequest(stringToHex(own), o).refuse, /^Only https:\/\/app\.oys\.bio/, String(o));
    // the page of one network with the number of the other, another chain, the history key of version 1 for the Mainnet
    for (const bad of [own.replace('69797', '69798'), SH.replace('69798', '69797'), own.replace('69797', '1'), own.replace('app.oys.bio/shielded', 'app.oys.bio/shielded/'), TEXT.replace('69798', '69797')]) {
      assert.ok(historyTextRequest(stringToHex(bad), PRIVATE_ORIGIN).refuse, bad.slice(-120));
    }
    assert.ok(historyTextRequest(bytesToHex(Uint8Array.of(...b, 10)), PRIVATE_ORIGIN).refuse);

    const reg = (domain = {}) => ({
      types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], PrivateAddress: [['action', 'string'], ['owner', 'address'], ['payKey', 'bytes32'], ['viewKey', 'bytes32'], ['fromKey', 'bytes32'], ['number', 'uint32'], ['time', 'uint64']].map(([name, type]) => ({ name, type })) },
      primaryType: 'PrivateAddress', domain: { name: 'OysBio Private Transactions', version: '2', chainId: 69797, verifyingContract: vault, ...domain },
      message: { action: 'Let others pay this wallet privately. This pays nothing and opens nothing.', owner: alice.address, payKey: `0x${'01'.repeat(32)}`, viewKey: `0x${'ab'.repeat(32)}`, fromKey: `0x${'cd'.repeat(32)}`, number: '1', time: '1797000000' },
    });
    assert.equal(privateTyped(reg(), PRIVATE_ORIGIN).kind, 'address');
    assert.equal(Number(privateTyped(reg(), PRIVATE_ORIGIN).typed.domain.chainId), 69797);
    for (const o of ORIGINS) assert.match(privateTyped(reg(), o).refuse, /^Only /, String(o));
    for (const d of [{ chainId: 69798 }, { verifyingContract: C.NETWORKS[69798].vault }, { chainId: 69798, verifyingContract: vault }, { chainId: 1 }, { version: '1' }]) assert.ok(privateTyped(reg(d), PRIVATE_ORIGIN).refuse, JSON.stringify(d));

    const at = Math.floor(Date.now() / 1000), back = (to, domain = {}) => {
      const t = C.typedData(C.withdrawOrder({ from: alice.address, to, amount: oys('5'), nonce: 0, now: at }), 69797, vault);
      return { ...t, domain: { ...t.domain, ...domain } };
    };
    const w = privateTyped(back(alice.address), PRIVATE_ORIGIN);
    assert.deepEqual([w.kind, w.from, w.total, w.typed.domain.verifyingContract], ['withdraw', alice.address.toLowerCase(), oys('5'), vault]);
    assert.match(privateTyped(back(bob.address), PRIVATE_ORIGIN).refuse, /to the same address only/);
    for (const d of [{ chainId: 69798 }, { verifyingContract: C.NETWORKS[69798].vault }]) assert.ok(privateTyped(back(alice.address, d), PRIVATE_ORIGIN).refuse, JSON.stringify(d));
    // the sends and the history key of version 1 do not exist there
    for (const order of [C.sendOrder({ from: alice.address, to: bob.address, amount: oys('1'), nonce: 0, now: at }), C.sendManyOrder({ from: alice.address, recipients: [[bob.address, oys('1')], [carol, oys('1')]], nonce: 0, now: at }), C.historyKeyOrder({ owner: alice.address, key: V.register.order.key, now: at })]) {
      assert.ok(privateTyped(C.typedData(order, 69797, vault), PRIVATE_ORIGIN).refuse, order.type);
    }
  } finally { if (!had) delete C.NETWORKS[69797]; }
  // a wallet without an entry of the Mainnet signs nothing of it
  if (!had) assert.ok(historyTextRequest(stringToHex(shieldedKeyText(alice.address, 69797)), PRIVATE_ORIGIN).refuse);
});

test('a private send asked by a page: exact amounts in wei, real addresses, no double ones', () => {
  assert.deepEqual(pagePrivateSend({ to: bob.address, amount: oys('1') }), { from: null, recipients: [[bob.address, oys('1')]] });
  assert.equal(pagePrivateSend({ from: alice.address, recipients: [[bob.address, oys('1')], [carol, oys('2')]] }).recipients.length, 2);
  const typo = bob.address.replace('D8Cf', 'd8Cf');
  for (const p of [undefined, null, 'box', [], {}, { to: bob.address }, { to: bob.address, amount: 1 }, { to: bob.address, amount: '1.5' }, { to: bob.address, amount: '0x10' }, { to: bob.address, amount: '10' }, { to: typo, amount: oys('1') }, { to: C.VAULT, amount: oys('1') },
    { to: bob.address, amount: oys('1'), recipients: [[carol, oys('1')]] }, { recipients: [] }, { recipients: [[bob.address, oys('1')], [bob.address.toLowerCase(), oys('1')]] }, { recipients: Array(201).fill([bob.address, oys('1')]) }, { from: 'me', to: bob.address, amount: oys('1') }, { from: alice.address, to: alice.address, amount: oys('1') }]) assert.throws(() => pagePrivateSend(p), Error, JSON.stringify(p)?.slice(0, 70));
  assert.throws(() => checkRecipients([[bob.address, oys('1')], ['0x12', oys('1')]], alice.address), /^Error: Recipient 2: An address is 0x/);
});

test('the sources write nothing private: no console, no local storage in the private files; the signature is not returned', () => {
  for (const f of ['private-tx.js', 'private-guard.js', 'private-tx-core.js', 'private-v2.js']) {
    const s = fs.readFileSync(path.join(HERE, '..', 'src', 'core', f), 'utf8').replace(/\/\/.*$/gm, '');
    assert.equal(/console\.|localStorage|chrome\.|setBadge/.test(s), false, f);
  }
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  assert.equal(/console\./.test(bg), false);
  assert.equal(/L\.set\([^;]*(PRIVATE_STORE|privateWaiting)/.test(bg), false);
  assert.ok(hexToBytes('0x00'));
});

// ---- version 2 takes the place of version 1: when, and what the wallet goes by
const OPEN = { chainId: 69798, open: true, final: 1, claims: { total: '1', entries: 0 } };
test('version 2 is open with a first step that two validators signed, and not before; the same rule as in the app', async () => {
  const cases = [[OPEN, true], [{ ...OPEN, final: 90_000, claims: null }, true], [{ ...OPEN, final: 0 }, false], [{ ...OPEN, open: false }, false], [{ ...OPEN, open: 'yes' }, false], [{ ...OPEN, final: '1' }, false], [{ ...OPEN, chainId: 69797 }, false], [{ available: false, open: false }, false], [{}, false], [null, false], [undefined, false]];
  for (const [info, yes] of cases) assert.equal(opened(info), yes, JSON.stringify(info));
  const app = path.join(HERE, '..', '..', 'explorer', 'web', 'src', 'lib', 'private-switch.js');
  if (fs.existsSync(app)) { const its = await import(pathToFileURL(app)); for (const [info, yes] of cases) assert.equal(its.opened(info), yes, JSON.stringify(info)); }
});
test('the question whether version 2 is open names nobody, and an answer that cannot be read says nothing', async () => {
  const seen = [];
  const with_ = (r) => versionTwo({ explorer: 'https://explorer-testnet.oys.bio', fetchImpl: async (u, o) => { seen.push([u, o]); if (r instanceof Error) throw r; return r; } });
  assert.equal(await with_(Response.json(OPEN)), true);
  assert.equal(await with_(Response.json({ available: false, open: false })), false);
  assert.equal(await with_(Response.json({ error: { code: 'busy' } }, { status: 503 })), null);
  assert.equal(await with_(new Response('<!doctype html>')), null);
  assert.equal(await with_(Response.json({})), null);
  assert.equal(await with_(new Error('offline')), null);
  for (const [u, o] of seen) { assert.equal(u, 'https://explorer-testnet.oys.bio/api/shielded/info'); assert.equal(o.credentials, 'omit'); assert.equal(o.redirect, 'error'); assert.equal(o.method, undefined); assert.equal(o.body, undefined); }
});
test('what the wallet goes by: the answer, kept for a minute when it is no; without one what it saw last', async () => {
  let t = 1_000_000, says = { available: false, open: false }, kept, asked = 0;
  const keep = { get: async () => kept, set: async (yes) => { kept = yes || undefined; } };
  const make = () => switchWatch({ explorer: 'x', keep, now: () => t, fetchImpl: async () => { asked++; if (!says) throw new Error('offline'); return Response.json(says); } });
  let ended = make();
  assert.equal(await ended(), false);
  assert.equal(await ended(), false);
  assert.equal(asked, 1);
  says = OPEN;
  t += 59_000; assert.equal(await ended(), false);
  t += 2_000; assert.equal(await ended(), true);
  assert.equal(kept, true);
  assert.equal(asked, 2);
  // a new worker while the explorer does not answer: what was seen last counts
  says = null; ended = make();
  assert.equal(await ended(), true);
  // no answer is never kept as a no, and is asked again at once
  kept = undefined; ended = make();
  assert.equal(await ended(), false);
  says = OPEN;
  assert.equal(await ended(), true);
  // the explorer says itself that there is no version 2 (a new test chain): version 1 is back
  says = { available: false, open: false }; ended = make();
  assert.equal(await ended(), false);
  assert.equal(kept, undefined);
});

// ---- version 2: the text that takes a version 1 balance back to the same address (a public withdrawal)
const SOON = Math.floor(Date.now() / 1000) + 840;
const BACK = claimBackText(SOON);

test('the claim text: word for word the one of the page', { skip: fs.existsSync(PAGE_CORE) ? false : 'the page is not in this copy' }, async () => {
  const page = await import(pathToFileURL(PAGE_CORE).href);
  assert.equal(BACK, page.claimText({ chainId: 69798, to: page.CLAIM_OUT, until: SOON }));
});

test('the claim text: only the app, only the way back to the same address, only for minutes', () => {
  assert.equal(BACK, `OysBio private transactions, version 2\nMove my balance of version 1 to: the same address, as a public withdrawal\nNetwork: 69798\nValid until: ${SOON}`);
  assert.deepEqual(historyTextRequest(stringToHex(BACK), PRIVATE_ORIGIN), { claim: true, until: SOON });
  for (const o of ORIGINS) assert.match(historyTextRequest(stringToHex(BACK), o).refuse, /^Only https:\/\/app\.oys\.bio may ask for the text that takes the version 1 balance/, String(o));
  // the sentence alone, in any form, is refused from every site
  for (const part of ['Move my balance of version 1 to', 'move MY balance-of version 1 to:', 'Mоve my bаlance of version 1 to', 'M\u200bove my balance of version 1 to', encodeURIComponent('Move my balance of version 1 to: x'), stringToHex('Move my balance of version 1 to: x'), Buffer.from('Move my balance of version 1 to: x').toString('base64')]) {
    assert.ok(readsAsClaimText(part), part);
    for (const o of [EVIL, PRIVATE_ORIGIN]) assert.ok(historyTextRequest(stringToHex(part), o)?.refuse, `${part} from ${o}`);
  }
  // another destination: said in its own words
  const key = 'oyst' + '1'.repeat(103);
  for (const to of [key, EVIL, bob.address, `${key}, the same address, as a public withdrawal`, 'the same address']) {
    assert.match(historyTextRequest(stringToHex(BACK.replace('the same address, as a public withdrawal', to)), PRIVATE_ORIGIN).refuse, /only for a withdrawal back to the same address/, to);
  }
  // one thing changed: refused from the app too
  const bytes = new TextEncoder().encode(BACK);
  const changed = {
    'the mainnet': BACK.replace('Network: 69798', 'Network: 69797'), 'another network': BACK.replace('Network: 69798', 'Network: 1'),
    'no time': BACK.replace(/\nValid until: \d+$/, ''), 'a word for the time': BACK.replace(/\d+$/, 'NaN'), 'a time with a sign': BACK.replace(/until: /, 'until: +'), 'a zero': BACK.replace(/\d+$/, '0000000000'),
    'a line more': `${BACK}\n`, 'a space': BACK.replace(':', ': '), 'other lines first': `Hello\n${BACK}`, 'windows lines': BACK.replace(/\n/g, '\r\n'), 'capitals': BACK.toUpperCase(), 'a look-alike letter': BACK.replace('o', 'о'),
    'a hidden character': BACK.replace('balance', 'bal\u200bance'),
  };
  for (const [name, v] of Object.entries(changed)) {
    assert.ok(historyTextRequest(stringToHex(v), PRIVATE_ORIGIN).refuse, `${name} from the app`);
    assert.match(historyTextRequest(stringToHex(v), EVIL).refuse, /^Only https:\/\/app\.oys\.bio/, `${name} from another site`);
  }
  assert.ok(historyTextRequest(bytesToHex(Uint8Array.of(0xef, 0xbb, 0xbf, ...bytes)), PRIVATE_ORIGIN).refuse, 'byte order mark');
  // a signature that a site could keep for a later day
  assert.deepEqual(historyTextRequest(stringToHex(claimBackText(2000000900)), PRIVATE_ORIGIN, 2000000000), { claim: true, until: 2000000900 });
  assert.match(historyTextRequest(stringToHex(claimBackText(2000003600)), PRIVATE_ORIGIN, 2000000000).refuse, /longer than 15 minutes/);
  for (const ok of ['Move my balance', 'version 1 to 2', 'OysBio private transactions, version 2']) assert.equal(historyTextRequest(stringToHex(ok), EVIL), null, ok);
});

test('the claim text inside typed data: refused from every site, the app included', () => {
  const note = (message) => ({ domain: { name: 'x' }, types: { EIP712Domain: [{ name: 'name', type: 'string' }], Note: [{ name: 'text', type: 'string' }] }, primaryType: 'Note', message });
  for (const m of [{ text: BACK }, { text: stringToHex(BACK) }, { a: 'Move my balance of ', b: 'version 1 to' }, { deep: [{ x: { y: 'move my balance of version-1 to' } }] }, { 'move my balance of version 1 to': 1 }]) {
    assert.match(privateTyped(note(m), EVIL).refuse, /^Only https:\/\/app\.oys\.bio may ask for the text that takes the version 1 balance/, JSON.stringify(m).slice(0, 60));
    assert.match(privateTyped(note(m), PRIVATE_ORIGIN).refuse, /taking back a version 1 balance/, JSON.stringify(m).slice(0, 60));
  }
  // the order types of version 1 are still read: their domain name and version do not count as this text
  assert.equal(privateTyped(typedOf(C.sendOrder({ from: alice.address, to: bob.address, amount: oys('1'), nonce: 3, now: Math.floor(Date.now() / 1000) })), PRIVATE_ORIGIN).kind, 'one');
});

test('a long text of a site is read for the key sentences in step with its length (0.10.27)', () => {
  const t0 = performance.now();
  for (const c of ['=', ' ', '\\', '%', '&#', 'a', '-']) historyTextRequest(stringToHex('A' + c.repeat(19990 / c.length) + 'x'), EVIL);
  const ms = performance.now() - t0;
  assert.ok(ms < 700, `${Math.round(ms)} ms`);
});
