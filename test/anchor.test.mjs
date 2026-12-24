// The private page inside the wallet checks the anchor contract of the private service (0.10.16; OYS-573 and OYS-587, round 5 of the audit).
// The page takes a signed state of the service only when the anchor contract on the chain has the same head at that place, read at a final
// block (src/private/app/lib/shielded-client.js checkAnchor, a byte-for-byte copy of the app's file). The page part of
// shielded/service/test/anchor.test.mjs of the chain repository, against a fake `call` of the contract: ok, pending, another head refused, an
// older state refused, busy; each with a control. And the policy of the page (src/private/app.html) lets it reach the node it reads.
//   node --test test/anchor.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toFunctionSelector } from 'viem';
import { ANCHORS, checkAnchor, rpcAt } from '../src/private/app/lib/shielded-client.js';
import { NETWORKS } from '../src/private/app/lib/private-tx-core.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WALLET = path.join(HERE, '..');
const read = (...p) => fs.readFileSync(path.join(WALLET, ...p), 'utf8');
const ADDR = '0x' + 'ab'.repeat(20);
const ZERO = '0x' + '00'.repeat(32);
const word = (n) => BigInt(n).toString(16).padStart(64, '0');
const HEAD = '0x' + '5e'.repeat(32), OTHER = '0x' + '7a'.repeat(32);
const SEL = { headAt: toFunctionSelector('headAt(uint256)').slice(2), last: toFunctionSelector('last()').slice(2) };

// The contract as the page sees it: `line` holds the head of each place that is on the chain at a final block, `top` the newest place.
// Every call is kept, so a test can see what the page asked and at which block.
function contract({ line = {}, top = { seq: 0, head: ZERO }, to = ADDR } = {}) {
  const calls = [];
  const call = async (method, params) => {
    calls.push([method, params]);
    assert.equal(method, 'eth_call');
    const [c, tag] = params;
    assert.equal(c.to, to);
    assert.equal(tag, 'finalized', 'the page reads the contract at a final block only');
    const d = c.data.slice(2);
    if (d.startsWith(SEL.last)) { assert.equal(d.length, 8); return '0x' + word(top.seq) + top.head.slice(2); }
    if (d.startsWith(SEL.headAt)) { assert.equal(d.length, 8 + 64); return line[Number(BigInt('0x' + d.slice(8)))] ?? ZERO; }
    throw new Error('no such function');
  };
  return { call, calls };
}
const state = (seq, head = HEAD) => ({ seq, head });
const sees = (s, c, more = {}) => checkAnchor(s, { chainId: 69798, anchor: ADDR, call: c.call, ...more });

test('anchor (wallet page): the head on the chain at the place of the state is the same: ok, read with headAt at a final block', async () => {
  const c = contract({ line: { 41: HEAD, 42: OTHER }, top: { seq: 42, head: OTHER } });
  assert.equal(await sees(state(41), c), 'ok');
  assert.equal(c.calls.length, 1, 'one call when the head is there');
  assert.equal(c.calls[0][1][0].data, '0x' + SEL.headAt + word(41));
  // upper-case hex from a node is the same head
  const upper = contract({ line: { 41: '0x' + HEAD.slice(2).toUpperCase() } });
  assert.equal(await sees(state(41), upper), 'ok');
  // control: the same place with the head of the next one is not ok
  await assert.rejects(sees(state(41, OTHER), c), (e) => e.code === 'statement');
});

test('anchor (wallet page): a step on its way to the chain is pending, not ok and not refused', async () => {
  const c = contract({ line: { 41: HEAD }, top: { seq: 41, head: HEAD } });
  assert.equal(await sees(state(42), c), 'pending');
  assert.deepEqual(c.calls.map(([, p]) => p[0].data.slice(2, 10)), [SEL.headAt, SEL.last], 'headAt first, then last');
  assert.equal(await sees(state(50), c), 'pending', 'several steps ahead of the chain');
  // control: once the step is on the chain the same state is ok
  const later = contract({ line: { 41: HEAD, 42: HEAD }, top: { seq: 42, head: HEAD } });
  assert.equal(await sees(state(42), later), 'ok');
});

test('anchor (wallet page): another head at that place is refused: the service shows a book that is not the one on the chain', async () => {
  const c = contract({ line: { 41: OTHER }, top: { seq: 41, head: OTHER } });
  await assert.rejects(sees(state(41), c), (e) => e.code === 'statement' && /not the one on the chain/.test(e.message) && /nothing can be sent/i.test(e.message));
  // whatever else the chain says: a head there that is not this one is never pending
  const ahead = contract({ line: { 41: OTHER }, top: { seq: 10, head: OTHER } });
  await assert.rejects(sees(state(41), ahead), (e) => e.code === 'statement');
  // control: the head of the chain is taken
  assert.equal(await sees(state(41, OTHER), c), 'ok');
});

test('anchor (wallet page): a place before the start of the line on the chain is refused as an older state', async () => {
  // the line starts at 100 (the contract keeps nothing before its first place): a state of place 90 or 100 with nothing there is older
  const c = contract({ line: { 101: OTHER }, top: { seq: 101, head: OTHER } });
  await assert.rejects(sees(state(90), c), (e) => e.code === 'statement' && /older state than the one on the chain/.test(e.message));
  await assert.rejects(sees(state(101), contract({ line: {}, top: { seq: 101, head: OTHER } })), (e) => e.code === 'statement' && /older state/.test(e.message), 'the newest place itself with nothing at it');
  // control: one place after the newest one is pending
  assert.equal(await sees(state(102), c), 'pending');
});

test('anchor (wallet page): a chain that cannot be read is busy, never ok', async () => {
  const busy = (call) => assert.rejects(checkAnchor(state(41), { chainId: 69798, anchor: ADDR, call }), (e) => e.code === 'busy' && /cannot be read/.test(e.message));
  await busy(async () => { throw new Error('down'); });
  await busy(async () => '0x');
  await busy(async () => null);
  await busy(async () => ({ result: HEAD }));
  await busy(async () => '0x' + 'ab'.repeat(31)); // 31 bytes
  await busy(async () => HEAD.slice(0, 40) + 'zz' + HEAD.slice(42)); // not hex
  // headAt answers nothing there, then last cannot be read: still busy, not pending
  let n = 0;
  await busy(async () => (n++ === 0 ? ZERO : Promise.reject(new Error('timeout'))));
  // control: the same calls with real answers are ok
  assert.equal(await checkAnchor(state(41), { chainId: 69798, anchor: ADDR, call: contract({ line: { 41: HEAD } }).call }), 'ok');
});

test('anchor (wallet page): no contract on a network: ok without a call, as before round 5', async () => {
  let asked = 0;
  assert.equal(await checkAnchor(state(41), { chainId: 69798, anchor: null, call: async () => { asked++; return ZERO; } }), 'ok');
  assert.equal(await checkAnchor(state(41), { chainId: 1, call: async () => { asked++; return ZERO; } }), 'ok', 'a chain with no ANCHORS entry');
  assert.equal(asked, 0);
});

test('anchor (wallet page): the built-in contracts are the registered ones, and the page reads them from the public node of their network', async (t) => {
  for (const [id, a] of Object.entries(ANCHORS)) {
    if (!a) continue;
    assert.match(a, /^0x[0-9a-f]{40}$/, `${id}: a lower-case address`);
    assert.ok(NETWORKS[id], `${id}: a network of the page`);
    // the default call: an eth_call to NETWORKS[id].rpc, without cookies, at a final block, to the built-in contract
    const real = globalThis.fetch, seen = [];
    globalThis.fetch = async (url, init) => { seen.push([url, init]); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: HEAD })); };
    try { assert.equal(await checkAnchor(state(7), { chainId: Number(id) }), 'ok'); } finally { globalThis.fetch = real; }
    assert.equal(seen.length, 1);
    assert.equal(seen[0][0], NETWORKS[id].rpc);
    assert.equal(seen[0][1].method, 'POST');
    assert.equal(seen[0][1].credentials, 'omit');
    const body = JSON.parse(seen[0][1].body);
    assert.deepEqual([body.method, body.params[0].to, body.params[0].data, body.params[1]], ['eth_call', a, '0x' + SEL.headAt + word(7), 'finalized']);
  }
  // an answer with an error is no answer (busy above)
  await assert.rejects(rpcAt('https://rpc.oys.bio', 'eth_call', [], { fetch: async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000 } })) }), /rpc/);
  await assert.rejects(rpcAt('https://rpc.oys.bio', 'eth_call', [], { fetch: async () => new Response('{}', { status: 503 }) }), /rpc/);
  // the chain repository's registries name the same contracts (full project only)
  const reg = (net) => path.join(WALLET, '..', 'chain', net, 'contracts.json');
  if (!fs.existsSync(reg('mainnet'))) return t.skip('registries not in this checkout');
  for (const [net, id] of [['mainnet', 69797], ['testnet', 69798]]) {
    if (!fs.existsSync(reg(net))) continue;
    const j = JSON.parse(fs.readFileSync(reg(net), 'utf8')), d = (j.contracts || j).OysBioShieldedAnchor;
    if (!d) { assert.equal(ANCHORS[id] ?? null, null, `${net}: no contract, none built in`); continue; }
    assert.equal(ANCHORS[id], String(d.address).toLowerCase(), `${net}: the registered contract`);
  }
});

test('anchor (wallet page): the policy of app.html names the public node of every network with an anchor contract (both, once one is set)', () => {
  const html = read('src', 'private', 'app.html');
  const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1];
  const connect = policy.split(';').map((d) => d.trim().split(/\s+/)).find(([k]) => k === 'connect-src').slice(1);
  const set = Object.entries(ANCHORS).filter(([, a]) => a);
  for (const [id] of set) assert.ok(connect.includes(new URL(NETWORKS[id].rpc).origin), `${id}: ${NETWORKS[id].rpc} is in connect-src, or every read of the anchor ends as busy`);
  if (set.length) for (const o of ['https://rpc.oys.bio', 'https://testnet-rpc.oys.bio']) assert.ok(connect.includes(o), o);
  // the wallet has a host permission for each of them (the page reads the node without depending on its CORS answer)
  const hosts = JSON.parse(read('src', 'manifest.json')).host_permissions;
  for (const [id] of set) assert.ok(hosts.includes(`${new URL(NETWORKS[id].rpc).origin}/*`), id);
  // the page asks its explorer first and falls back to the node of its network (the explorer does not take /call from the wallet's origin)
  const page = read('src', 'private', 'app', 'pages', 'Shielded.vue');
  assert.match(page, /const chainCall = async \(method, params\) => \{[\s\S]{0,300}?return sc\.rpcAt\(sc\.NETWORK\.rpc, method, params\);/);
  assert.match(page, /sc\.checkAnchor\(n, \{ call: chainCall \}\)/);
});
