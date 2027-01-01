// What a window showed is what is signed: the account a site gets, the network fee of a swap and of a Revoke, and the account a page
// of the wallet made a transaction for.
//   node --test test/fv3-audit.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseTransaction, formatEther, encodeAbiParameters } from 'viem';
import { load, ui, page, L, S, chain, RPC, server } from './fake-chrome.mjs';
import { NETWORKS } from '../src/core/networks.js';
import { PQ_NETWORKS, neverEnrol } from '../src/core/pq-account.js';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
globalThis.location = { search: '?net=mainnet&view=chat', href: 'x' };
await load('background.js', 'fv3-bg.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
await ui('addAccount');
const accounts = (await ui('state')).accounts.map((a) => a.address);
const TOKEN = '0x' + '7'.repeat(40), SPENDER = '0x' + '8'.repeat(40), SITE = 'https://shop.example';
const first = async () => Object.keys((await S.get('pending')).pending || {})[0];
const sites = async () => JSON.stringify((await L.get('sites')).sites || {}).toLowerCase();

test('a site is connected with the account the window showed, not with one picked meanwhile', async () => {
  await ui('select', { index: 0 });
  await page('c1', 'eth_requestAccounts', []);
  const id = await first();
  await ui('select', { index: 1 }); // in another window
  const r = await ui('resolve', { id, approve: true, from: accounts[0] });
  assert.match(r.error || '', /account changed in another window/);
  assert.ok(!(await sites()).includes(accounts[1].toLowerCase()), 'the other account is not given to the site');
  assert.equal(await first(), id, 'the request still waits');
  const ok = await ui('resolve', { id, approve: true, from: accounts[1] });
  assert.ok(!ok.error);
  assert.ok((await sites()).includes(accounts[1].toLowerCase()) && !(await sites()).includes(accounts[0].toLowerCase()));
});

test('a text that names no account is signed only with the account the window showed; reject needs no account', async () => {
  await ui('select', { index: 1 });
  await page('s1', 'personal_sign', ['0x68656c6c6f']);
  const id = await first();
  assert.ok(id, 'the text waits');
  {
    await ui('select', { index: 0 });
    assert.match((await ui('resolve', { id, approve: true, from: accounts[1] })).error || '', /account changed in another window/);
    await ui('resolve', { id, approve: false, from: accounts[1] });
  }
  assert.equal(await first(), undefined);
  const pop = fs.readFileSync(new URL('../src/popup.js', import.meta.url), 'utf8');
  assert.match(pop, /call\('resolve', \{ id: b\.dataset\.id, approve: b\.dataset\.approve === '1', from: shown\(\)/);
  assert.match(pop, /changes\.selected && !busy && app\.dataset\.screen === 'approve'\) \{ heldId = null; feeShown = [^;]+; render\(\)/);
});

test('Revoke: the fee is read first and bounds what is signed; without it nothing is sent', async () => {
  await ui('select', { index: 0 });
  chain.sent.length = 0; chain.gasPrice = 1000000000n;
  const args = { from: accounts[0], network: 'mainnet', kind: 'token', token: TOKEN, spender: SPENDER };
  assert.match((await ui('revoke', args)).error || '', /Review the network fee first/);
  const q = await ui('revokeQuote', args);
  assert.ok(Number(q.maxFee) > 0, JSON.stringify(q));
  chain.gasPrice = 50000000000n;
  assert.match((await ui('revoke', { ...args, maxFee: q.maxFee })).error || '', /network fee went up/);
  assert.equal(chain.sent.length, 0);
  chain.gasPrice = 1000000000n;
  assert.ok((await ui('revoke', { ...args, maxFee: q.maxFee })).hash);
  assert.equal(chain.sent.length, 1);
});

test('Swap: the review names the fee; when the price of gas cannot be read there is no review and nothing is sent', async () => {
  const real = globalThis.fetch, n = NETWORKS.mainnet;
  globalThis.fetch = async (u, o) => (String(u).includes('/api/swap') ? new Response(JSON.stringify({ enabled: true, name: 'OysBio DeFi', router: n.dex.router, factory: n.dex.factory, woys: n.dex.woys, tokens: [{ native: true, symbol: 'OYS', decimals: 18 }, { address: n.dex.woys, symbol: 'WOYS', decimals: 18, listed: true, wrapped: true }] }), { status: 200, headers: { 'content-type': 'application/json' } }) : real(u, o));
  const args = { from: accounts[0], network: 'mainnet', toToken: n.dex.woys, amount: '0.001' };
  chain.call = (c) => ({ '0x95d89b41': encodeAbiParameters([{ type: 'string' }], ['WOYS']), '0x313ce567': encodeAbiParameters([{ type: 'uint8' }], [18]) })[String(c.data).slice(0, 10)] || '0x';
  try {
    chain.sent.length = 0; chain.gasPrice = 1000000000n;
    const q = await ui('swapQuote', args);
    assert.equal(q.kind, 'wrap', JSON.stringify(q));
    chain.gasPrice = 1000000000000n; // a thousand times the price that was shown
    assert.match((await ui('swap', { ...args, minOut: q.minOut, priceAt: q.priceAt })).error || '', /price of gas went up/);
    assert.match((await ui('swap', { ...args, minOut: q.minOut, priceAt: null })).error || '', /Review the network fee first/);
    assert.equal(chain.sent.length, 0);
    chain.gasPrice = 1000000000n;
    chain.answer = async (m) => (['eth_gasPrice', 'eth_getBlockByNumber', 'eth_maxPriorityFeePerGas', 'eth_feeHistory'].includes(m.method) ? { error: { code: -32000, message: 'busy' } } : undefined);
    assert.ok((await ui('swapQuote', args)).error, 'no price, no review');
    chain.answer = null;
    ui('swap', { ...args, minOut: q.minOut, priceAt: q.priceAt }).catch(() => {});
    for (let i = 0; i < 100 && !chain.sent.length; i++) await new Promise((r) => setTimeout(r, 20));
    const tx = parseTransaction(chain.sent[0]);
    assert.ok(Number(formatEther(tx.gas * (tx.maxFeePerGas || tx.gasPrice))) <= Number(q.maxFee), 'the fee signed is not above the fee shown');
  } finally { globalThis.fetch = real; chain.answer = null; chain.call = () => '0x'; chain.gasPrice = 1000000000n; }
});

test('a page of the wallet sends only with the account it made the transaction for (expect)', async () => {
  const w = await load('private/wallet.js', 'fv3-wallet.mjs');
  const asked = [], real = chrome.runtime.sendMessage;
  chrome.runtime.sendMessage = async (m) => { asked.push(m.action); return { error: 'asked' }; };
  try {
    Object.assign(w.wallet, { account: accounts[1].toLowerCase(), unlocked: true });
    const to = '0x577560e8de875c80d0cc69f85d147a380377fd68';
    await assert.rejects(w.sendTransaction({ to, data: '0x', expect: accounts[0] }), /another account now\. Nothing was sent/);
    assert.deepEqual(asked, []);
    await assert.rejects(w.sendTransaction({ to, data: '0x', expect: accounts[1] }), /asked/);
    assert.deepEqual(asked, ['ctQuote']);
  } finally { chrome.runtime.sendMessage = real; }
});

test('every Safe owner, guardian, attestor, relayer and bridge validator of the registry is refused hybrid enrolment', (t) => {
  for (const net of ['mainnet', 'testnet']) {
    const file = new URL(`../../chain/${net}/contracts.json`, import.meta.url);
    if (!fs.existsSync(file)) return t.skip('the registry is not in this copy');
    const j = JSON.parse(fs.readFileSync(file, 'utf8')), n = { ...NETWORKS[net], key: net }, list = [];
    for (const s of [...(j.genesisSafes || []), j.governance?.guardian, j.governance?.governanceSafe]) list.push(...(s?.owners || []));
    for (const c of Object.values(j.contracts)) list.push(...[c.attestors, c.relayers].filter(Array.isArray).flat());
    for (const v of Object.values(j.bridge?.validators || {})) if (Array.isArray(v)) list.push(...v);
    list.push(...[j.bridge?.relayer, j.intents?.relayer, j.mining?.relayer, j.privacy?.relayer].filter(Boolean));
    assert.ok(list.length > 5 && PQ_NETWORKS[net]);
    assert.deepEqual([...new Set(list.map((a) => a.toLowerCase()))].filter((a) => !neverEnrol(n, a)), [], net);
  }
});

test('a page of the wallet follows a send whose answer was lost: it gets the hash and waits for the block (0.10.27)', async () => {
  const w = await load('private/wallet.js', 'fv3-wallet-lost.mjs');
  const real = chrome.runtime.sendMessage, hash = '0x' + 'ab'.repeat(32), to = '0x577560e8de875c80d0cc69f85d147a380377fd68';
  let lost = true;
  chrome.runtime.sendMessage = async (m) => (m.action === 'ctQuote' ? { kind: 'message', to, amount: '0', maxFee: '0.1', enough: true } : { error: 'It may have been sent.', ...(lost ? { unsure: { hash, network: 'mainnet' } } : {}) });
  const go = async () => { const p = w.sendTransaction({ to, data: '0x' }); for (let i = 0; i < 50 && !w.question.open; i++) await new Promise((r) => setTimeout(r, 5)); w.answer(true); return p; };
  try {
    Object.assign(w.wallet, { account: accounts[1].toLowerCase(), unlocked: true });
    assert.equal(await go(), hash);
    lost = false;
    await assert.rejects(go(), /may have been sent/, 'an error without a hash stays an error');
  } finally { chrome.runtime.sendMessage = real; }
});
