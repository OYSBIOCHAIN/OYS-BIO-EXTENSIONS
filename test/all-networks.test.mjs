// "All networks" on the home page (0.10.7): the pure combining logic in src/core/all-networks.js, and the popup's rules
// around it (display only: the network that sites see is not changed by it; balances are not stored).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { combineAll, priceKeyFor, allViewNetworks, sendAssetChoices } from '../src/core/all-networks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, '..', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');

const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const market = { chains: [
  { key: 'ethereum', native: { price: 'eth' }, tokens: [{ address: USDC, price: 'usdc' }] },
  { key: 'bsc', native: { price: 'bnb' }, tokens: [] },
] };
const prices = { assets: { eth: { usd: 2000, change24h: 10 }, usdc: { usd: 1 }, bnb: { usd: 500 }, oys: { usd: 0.3 } }, fiat: { usd: 1, myr: 4 } };
const WOYS = '0x00000000000000000000000000000000000000aa';
const N = {
  oys: { key: 'oysbio', name: 'OysBio Chain', symbol: 'OYS', oysbio: true, dex: { woys: WOYS } },
  test: { key: 'testnet', name: 'OysBio Testnet', symbol: 'tOYS', oysbio: true, testnet: true },
  eth: { key: 'ethereum', name: 'Ethereum', symbol: 'ETH' },
  bsc: { key: 'bsc', name: 'BNB Chain', symbol: 'BNB' },
  odd: { key: 'custom-137', name: 'Polygon', symbol: 'POL', custom: true },
};
const E = (n) => (10n ** 18n * BigInt(n)).toString();

test('all networks: zero balances are hidden, every row names its network', () => {
  const r = combineAll([
    { net: N.eth, pf: { balance: '0', tokens: [{ address: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, balance: '0' }] } },
    { net: N.bsc, pf: { balance: E(1), tokens: [] } },
  ], { market, prices });
  assert.deepEqual(r.rows.map((x) => [x.net, x.symbol]), [['bsc', 'BNB']]);
  assert.equal(r.rows[0].asset, '', 'the native coin has no token address');
  assert.equal(r.failed, 0);
});

test('all networks: sorted by value, then by amount; unpriced rows after the priced ones', () => {
  const r = combineAll([
    { net: N.odd, pf: { balance: E(1000), tokens: [] } }, // no price: after every priced row, first among the unpriced by amount
    { net: N.test, pf: { balance: E(50), tokens: [] } }, // test coins never have a price
    { net: N.eth, pf: { balance: E(1), tokens: [{ address: USDC, symbol: 'USDC', name: 'USD Coin', decimals: 6, balance: '3000000000' }] } },
    { net: N.bsc, pf: { balance: E(2), tokens: [] } },
  ], { market, prices });
  assert.deepEqual(r.rows.map((x) => `${x.net}:${x.symbol}`), ['ethereum:USDC', 'ethereum:ETH', 'bsc:BNB', 'custom-137:POL', 'testnet:tOYS']);
  assert.deepEqual(r.rows.map((x) => x.value), [3000, 2000, 1000, null, null]);
  assert.equal(r.total, 6000);
  assert.equal(r.priced, true);
  assert.ok(r.change24h && r.change24h.value > 0, 'the 24-hour move of ETH counts');
});

test('all networks: networks that did not answer are counted, the others still listed', () => {
  const r = combineAll([{ net: N.eth, failed: true }, { net: N.bsc, pf: { balance: E(1), tokens: [] } }, { net: N.oys, failed: true }, { failed: true }], { market, prices });
  assert.equal(r.failed, 2, 'a part without a network is not a network');
  assert.equal(r.rows.length, 1);
});

test('all networks: OYS and WOYS share the OYS price; Testnet has none; other tokens use the market list', () => {
  assert.equal(priceKeyFor(market, N.oys, null), 'oys');
  assert.equal(priceKeyFor(market, N.oys, WOYS.toUpperCase().replace('0X', '0x')), 'oys');
  assert.equal(priceKeyFor(market, N.oys, '0x00000000000000000000000000000000000000bb'), null);
  assert.equal(priceKeyFor(market, N.test, null), null);
  assert.equal(priceKeyFor(market, N.eth, null), 'eth');
  assert.equal(priceKeyFor(market, N.eth, USDC), 'usdc');
  assert.equal(priceKeyFor(market, N.odd, null), null);
});

test('all networks: no prices means no total, and values in another currency', () => {
  const parts = [{ net: N.oys, pf: { balance: E(10), tokens: [] } }];
  const none = combineAll(parts, { market, prices: null });
  assert.equal(none.total, null);
  assert.equal(none.priced, false);
  assert.equal(none.rows[0].amount, 10);
  const myr = combineAll(parts, { market, prices, fiat: 'myr' });
  assert.equal(myr.total, 10 * 0.3 * 4);
});

test('all networks: bad balances are skipped, test networks only when shown', () => {
  const r = combineAll([{ net: N.eth, pf: { balance: 'nonsense', tokens: [{ address: USDC, symbol: 'USDC', decimals: 6, balance: '-5' }] } }], { market, prices });
  assert.equal(r.rows.length, 0);
  assert.deepEqual(allViewNetworks([N.oys, N.test, N.eth], false).map((n) => n.key), ['oysbio', 'ethereum']);
  assert.deepEqual(allViewNetworks([N.oys, N.test, N.eth], true).map((n) => n.key), ['oysbio', 'testnet', 'ethereum']);
});

test('all networks: display only, never stored, no new host permissions', () => {
  const bg = read('background.js');
  const set = bg.slice(bg.indexOf('async setAllView'), bg.indexOf('async setAllView') + 200);
  assert.match(set, /allView: \w+ === true/);
  const sn = bg.slice(bg.indexOf('async setNetwork('), bg.indexOf('// the popup\'s "All networks" view'));
  assert.doesNotMatch(sn, /allView/, 'a site that switches the network does not touch the all view');
  const pa = bg.slice(bg.indexOf('async portfolioAll'), bg.indexOf('async portfolioAll') + 1500);
  assert.ok(pa.length > 100, 'portfolioAll is there');
  assert.doesNotMatch(pa, /\.set\(|storage/, 'the balances of every network are never written to storage');
  assert.match(pa, /nfts: false/);
  const m = JSON.parse(read('manifest.json'));
  assert.deepEqual(m.host_permissions, ['https://rpc.oys.bio/*', 'https://testnet-rpc.oys.bio/*', 'https://explorer.oys.bio/*', 'https://explorer-testnet.oys.bio/*', 'https://email.oys.bio/*']);
  const popup = read('popup.js');
  assert.match(popup, /data-key="__all"/);
  assert.match(popup, /Pick a network to see activity/);
});

test('Send opened from a token row of the all view keeps that token while the balances are read', () => {
  const tok = { address: USDC, symbol: 'USDC', decimals: 6, balance: '5000000' };
  // before the balances: the coin and the picked token, with the label read in the all view; the token is chosen
  const early = sendAssetChoices({ symbol: 'ETH', selected: USDC.toUpperCase().replace('0X', '0x'), known: [tok] });
  assert.deepEqual(early.map((o) => [o.label, o.selected]), [['ETH', false], ['USDC', true]]);
  // a token not known there gets a short address, still chosen
  const bare = sendAssetChoices({ symbol: 'ETH', selected: WOYS });
  assert.equal(bare.find((o) => o.selected).value, WOYS);
  // once read: the token from the list is chosen, not added twice
  const late = sendAssetChoices({ symbol: 'ETH', coinBalance: '1', tokens: [tok], selected: USDC, known: [tok] });
  assert.deepEqual(late.filter((o) => o.selected).map((o) => o.value), [USDC]);
  assert.equal(late.length, 2);
  assert.equal(sendAssetChoices({ symbol: 'ETH', tokens: [tok] }).find((o) => o.selected).value, '');
  const popup = read('popup.js');
  assert.match(popup.slice(popup.indexOf('function assetOptions'), popup.indexOf('function assetOptions') + 600), /sendAssetChoices\(/);
});

test('all view: one read at a time, a short RPC wait without retries, the shared network filter', () => {
  const popup = read('popup.js');
  const la = popup.slice(popup.indexOf('function loadAll('), popup.indexOf('async function loadAssets('));
  assert.match(la, /if \(pfAllBusy === key\) return;/);
  const bg = read('background.js');
  const pa = bg.slice(bg.indexOf('async portfolioAll'), bg.indexOf('async portfolioAll') + 1500);
  assert.match(pa, /allViewNetworks\(/);
  assert.match(pa, /retryCount: 0/);
  assert.match(read('core', 'assets.js'), /http\(n\.rpc, rpc\)/);
});

test('wallet pages: the short safety facts stay visible', () => {
  const page = read('private', 'Page.vue');
  assert.match(page, /Cannot be undone\. Validators together control the vault\. Same amounts in and out can be linked\./);
  assert.doesNotMatch(page, /ct-quick > p \{ display: none|\.ct-quick > p[^{]*\{ display: none/);
  assert.doesNotMatch(page.match(/<p v-if="VIEW === 'private'" class="iw-facts"[^<]*<\/p>/)[0], /\d/, 'validators are not numbered');
  assert.match(read('popup.js'), /On the chain, payments do not lead back to this wallet\./);
});
