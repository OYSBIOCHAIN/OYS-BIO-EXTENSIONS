// Data that a stranger wrote: a small request never makes the wallet work for long, never hides what it holds, and a route of the
// bridge that leaves coins behind is refused.
//   node --test test/hostile-data.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { encodeAbiParameters, encodeFunctionData, hashTypedData, parseAbi, parseAbiParameters } from 'viem';
import { load, ui, page, L, S, chain, RPC, server } from './fake-chrome.mjs';
import * as requests from '../src/core/requests.js';
import { tokenInfo } from '../src/core/assets.js';
import * as bridge from '../src/core/bridge.js';
import { standardPins, acrossQuote } from '../src/core/smart-bridge.js';

const { readTyped, nameText } = requests, { bridgePrepare, routerFetch, MAX_TX_TEXT } = bridge;
const realFetch = globalThis.fetch;
after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const quick = (ms, fn) => { const at = performance.now(); fn(); const took = performance.now() - at; assert.ok(took < ms, `${took.toFixed(0)} ms`); };

await load('background.js', 'hostile-bg.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
const me = (await ui('state')).accounts[0].address, to = '0x' + '22'.repeat(20);
const waiting = async () => Object.keys((await S.get('pending')).pending || {});
await page('c1', 'eth_requestAccounts', []);
await ui('resolve', { id: (await waiting())[0], approve: true });

// ---- typed data ----
test('typed data that names a field twice is refused at once, however deep', () => {
  const types = { T40: [{ name: 'v', type: 'uint256' }] };
  let message = { v: 1 };
  for (let i = 39; i >= 0; i--) { types[`T${i}`] = [{ name: 'a', type: `T${i + 1}` }, { name: 'a', type: `T${i + 1}` }]; message = { a: message }; }
  assert.ok(JSON.stringify({ types, message }).length < 4000, 'a small request');
  quick(1000, () => assert.throws(() => readTyped({ types, primaryType: 'T0', domain: {}, message }), /names a field twice/));
});

test('a field that the message does not hold is refused, also when every object has one of that name', () => {
  const ask = (name) => ({ types: { A: [{ name, type: 'B' }], B: [] }, primaryType: 'A', domain: {}, message: {} });
  for (const name of ['constructor', 'toString', '__proto__', 'x']) assert.throws(() => readTyped(ask(name)), /is missing/, name);
  assert.deepEqual(readTyped({ ...ask('constructor'), message: { constructor: {} } }).shown, { constructor: {} });
});

test('typed data with too many entries for its types, or nested without end, is refused at once', () => {
  const types = { M: [{ name: 'l', type: 'S[]' }], S: [{ name: 'x', type: 'D0[]' }] };
  for (let i = 0; i < 2000; i++) types[`D${i}`] = i < 1999 ? [{ name: 'n', type: `D${i + 1}[]` }] : [];
  quick(1500, () => assert.throws(() => readTyped({ types, primaryType: 'M', domain: {}, message: { l: Array.from({ length: 5000 }, () => ({ x: [] })) } }), /too many entries/));
  let deep = [];
  for (let i = 0; i < 500; i++) deep = [{ n: deep }];
  assert.throws(() => readTyped({ types: { N: [{ name: 'n', type: 'N[]' }] }, primaryType: 'N', domain: {}, message: { n: deep } }), /nested too deeply/);
});

test('large honest typed data is read as before: a tree of orders, a batch of 500 permits', () => {
  const item = { itemType: 2, token: '0x' + '11'.repeat(20), identifierOrCriteria: '7', startAmount: '1', endAmount: '1' };
  const types = { BulkOrder: [{ name: 'tree', type: `Order${'[2]'.repeat(6)}` }], Order: [{ name: 'offer', type: 'Item[]' }, { name: 'endTime', type: 'uint256' }],
    Item: [{ name: 'itemType', type: 'uint8' }, { name: 'token', type: 'address' }, { name: 'identifierOrCriteria', type: 'uint256' }, { name: 'startAmount', type: 'uint256' }, { name: 'endAmount', type: 'uint256' }] };
  let tree = { offer: [item], endTime: '1800000000' };
  for (let i = 0; i < 6; i++) tree = [tree, tree];
  const t = { types, primaryType: 'BulkOrder', domain: { name: 'Seaport', version: '1.6', chainId: 1 }, message: { tree } };
  const r = readTyped(JSON.stringify(t));
  assert.equal(hashTypedData(r.typed), hashTypedData(t));
  assert.deepEqual(r.shown, t.message);
  const batch = { types: { PermitBatch: [{ name: 'details', type: 'D[]' }, { name: 'spender', type: 'address' }], D: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }] }, primaryType: 'PermitBatch', domain: { name: 'Permit2' },
    message: { spender: item.token, details: Array.from({ length: 500 }, () => ({ token: item.token, amount: '5' })) } };
  assert.equal(readTyped(batch).shown.details.length, 500);
});

// ---- what a connected site sends ----
test('an amount or a gas limit longer than a word of the chain is refused; 32 bytes are read', async () => {
  const long = '0x' + '0'.repeat(63) + '12';
  assert.match((await page('v1', 'eth_sendTransaction', [{ from: me, to, value: long }])).error.message, /Invalid value/);
  assert.match((await page('v2', 'eth_sendTransaction', [{ from: me, to, value: '0x1', gas: long }])).error.message, /Invalid gas/);
  assert.equal((await waiting()).length, 0);
  assert.ok((await page('v3', 'eth_sendTransaction', [{ from: me, to, value: '0x' + '1'.padStart(64, '0') }])).pending);
  await ui('resolve', { id: (await waiting())[0], approve: false });
});

test('the length of a message counts its bytes', async () => {
  assert.match((await page('m1', 'personal_sign', ['\ufdfa'.repeat(100000), me])).error.message, /too long/);
  assert.ok((await page('m2', 'personal_sign', ['a'.repeat(150000), me])).pending);
  await ui('resolve', { id: (await waiting())[0], approve: false });
});

// ---- names of tokens ----
test('a token name that hides or turns text is shown with the character written out', async () => {
  const text = (s) => encodeAbiParameters([{ type: 'string' }], [s]);
  chain.call = (c) => ({ '0x95d89b41': text('US\u202eD'), '0x06fdde03': text('Dollar\u200b' + 'x'.repeat(5000)), '0x313ce567': encodeAbiParameters([{ type: 'uint8' }], [6]) })[String(c.data).slice(0, 10)] || '0x';
  try {
    const t = await tokenInfo({ id: 69797, name: 'x', symbol: 'OYS', rpc: RPC }, to);
    assert.equal(t.symbol, 'US[U+202E]D');
    assert.match(t.name, /^Dollar\[U\+200B\]x{41}$/);
  } finally { chain.call = () => '0x'; }
  assert.equal(nameText('Tether USD', 48), 'Tether USD');
  assert.equal(nameText(undefined, 48), '');
});

// ---- routes of the bridge ----
const A = '0x1234567890abcdef1234567890abcdef12345678', RCPT = '0xabcdefabcdefabcdefabcdefabcdefabcdefabcd', Z = '0x' + '0'.repeat(40), OTHER = '0x' + '44'.repeat(20);
const WETH = '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', HANDLER = '0x0f7ae28de1c8532170ad4ee566b5801485c13a0e', SPOKE = '0x09aea4b2242abc8bb4bb78d537a67a245a7bec64', PERIPHERY = '0x97ccdbea4632140639ad5ea9b944aa034eb15fd4';
const ABI = parseAbi([
  'function depositNative(address spokePool, address depositor, bytes32 recipient, address inputToken, uint256 inputAmount, bytes32 outputToken, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message)',
  'function drainLeftoverTokens(address token, address destination)', 'function withdraw(uint256 amount)',
  'function makeCallWithBalance(address target, bytes callData, uint256 value, (address token, uint256 offset)[] replacement)',
]);
const enc = (functionName, args) => encodeFunctionData({ abi: ABI, functionName, args }), b32 = (a) => '0x' + a.slice(2).padStart(64, '0');
const OUT = 9989000000000000n, PAY = '10000000000000000';
const drain = (token) => ({ target: HANDLER, callData: enc('drainLeftoverTokens', [token, RCPT]), value: 0n });
const unwrap = { target: HANDLER, callData: enc('makeCallWithBalance', [WETH, enc('withdraw', [OUT]), 0n, [{ token: WETH, offset: 4n }]]), value: 0n };
const message = (calls) => encodeAbiParameters(parseAbiParameters('((address target, bytes callData, uint256 value)[] calls, address fallbackRecipient)'), [{ calls, fallbackRecipient: Z }]);
const answer = (msg) => ({ expectedOutputAmount: '9788000000000000', minOutputAmount: '9788000000000000', expectedFillTime: 1, fees: { total: { amountUsd: '0.3', pct: '21000000000000000' } }, approvalTxns: null,
  inputToken: { chainId: 8453, address: Z }, outputToken: { chainId: 42161, address: Z }, inputAmount: PAY,
  swapTx: { chainId: 8453, to: PERIPHERY, value: PAY, data: enc('depositNative', [SPOKE, A, b32(HANDLER), '0x4200000000000000000000000000000000000006', BigInt(PAY), b32(WETH), OUT, 42161n, b32(Z), 1, 2, 0, msg]) } });
const across = (calls) => acrossQuote({ sp: standardPins(69797), from: 'base-eth', to: 'arb-eth', amount: PAY, sender: A, recipient: RCPT, fetchImpl: async () => ({ ok: true, status: 200, json: async () => answer(message(calls)) }) });

test('Across: the coin and the wrapped coin must both reach the recipient after the last call that makes them', async () => {
  assert.ok((await across([unwrap, drain(Z), drain(WETH)])).plan);
  for (const calls of [[unwrap, drain(OTHER)], [drain(Z), drain(WETH), unwrap], [unwrap, drain(WETH)], [drain(OTHER)]]) await assert.rejects(across(calls), /never hand the asset to the recipient/);
});

test('an answer of a router with more data than a transfer needs is refused before it is read', async () => {
  const w = (x) => BigInt(x).toString(16).padStart(64, '0'), n = 4000, size = 131072;
  const shared = '0x' + w(32) + w(64) + w(0) + w(n) + w(n * 32).repeat(n) + w(1) + w(96) + w(0) + w(size) + 'ab'.repeat(size); // every call names the same bytes
  const list = [{ id: 'base-eth', evm: true, chainId: 8453, token: null, symbol: 'ETH', chain: 'Base', decimals: 18 }, { id: 'arb-eth', evm: true, chainId: 42161, token: null, symbol: 'ETH', chain: 'Arbitrum', decimals: 18 }];
  const ask = { info: { assets: list }, mode: 'standard', router: 'across', from: 'base-eth', to: 'arb-eth', amount: PAY, sender: A, recipient: RCPT };
  const give = (body) => { globalThis.fetch = async () => new Response(JSON.stringify(body), { status: 200 }); };
  try {
    give(answer(shared));
    const at = performance.now();
    await assert.rejects(bridgePrepare(ask), /more data than a transfer needs/);
    assert.ok(performance.now() - at < 1000);
    give(answer(message([unwrap, drain(Z), drain(WETH)])));
    assert.equal((await bridgePrepare(ask)).kind, 'router', 'an honest answer passes');
    give({ a: [{ b: 'x'.repeat(MAX_TX_TEXT) }] });
    assert.equal((await (await routerFetch('https://x.example')).json()).a.length, 1);
    globalThis.fetch = async () => new Response('<html>', { status: 502 });
    const r = await routerFetch('https://x.example');
    assert.deepEqual([r.ok, r.status, await r.json()], [false, 502, null]);
  } finally { globalThis.fetch = realFetch; }
});
