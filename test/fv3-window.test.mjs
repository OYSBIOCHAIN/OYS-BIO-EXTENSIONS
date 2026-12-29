// The popup itself (src/popup.js) with two windows of the wallet open: a payment reviewed from one account is not paid by another
// one that was picked in the other window. The popup draws itself once more after the press; what it shows then was never reviewed.
//   node --test test/fv3-window.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { recoverTransactionAddress } from 'viem';
import { load, ui, L, chain, RPC, server, sleep } from './fake-chrome.mjs';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const el = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k in t ? t[k] : (t[k] = k === 'dataset' || k === 'style' ? {} : k === 'innerHTML' || k === 'value' || k === 'textContent' ? '' : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : el())), set: (t, k, v) => { t[k] = v; return true; }, apply: () => el() });
const els = {}, on = {};
globalThis.document = { getElementById: (i) => (['bal', 'as', 'list'].includes(i) ? null : (els[i] = els[i] || el())), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: el, documentElement: el(), body: el(), head: el() };
els.app = el(); els.app.addEventListener = (k, f) => { (on[k] = on[k] || []).push(f); };
globalThis.window = globalThis; globalThis.addEventListener = () => {}; globalThis.location = { search: '', href: 'x' };
globalThis.MutationObserver = class { observe() {} }; globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.close = () => {}; globalThis.requestAnimationFrame = () => 0;
globalThis.FormData = class { constructor(f) { this.v = f.values; } entries() { return Object.entries(this.v); } get(k) { return this.v[k]; } };

await load('background.js', 'fv3w-bg.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
await ui('addAccount');
await ui('select', { index: 0 });
const accounts = (await ui('state')).accounts.map((a) => a.address);
// what the home screen reads beside the account is left out: only the payment is looked at here
const USED = ['state', 'peek', 'quote', 'send', 'select'];
chrome.runtime.sendMessage = async (m) => (USED.includes(m.action) ? ui(m.action, m.args) : { error: 'left out' });
await load('popup.js', 'fv3w-popup.mjs', [{ name: 'tap', setup(b) { b.onLoad({ filter: /popup\.js$/ }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8') + ';globalThis.__w={render,get:()=>({view,note,busy}),view:(v)=>{view=v;note=null;}};', loader: 'js' })); } }]);
const press = async (values) => { for (const f of on.submit) await f({ preventDefault() {}, target: { dataset: { form: 'send' }, values, querySelector: () => null } }); };
const TO = '0x00000000000000000000000000000000000000aa', form = { to: TO, amount: '0.001' };
const review = async () => { await ui('select', { index: 0 }); __w.view({ name: 'send' }); await __w.render(); await press(form); assert.ok(__w.get().view.quote, JSON.stringify(__w.get().note)); };

test('a payment reviewed from one account is not sent from the account picked in another window', async () => {
  await sleep(100);
  await review();
  await ui('select', { index: 1 }); // the other window
  await press(form);
  assert.equal(chain.sent.length, 0, 'nothing may be sent from an account that was not shown');
  assert.match(__w.get().note.text, /account changed in another window/);
});
test('without a change the payment leaves from the account that was shown', async () => {
  await review();
  await press(form);
  assert.equal(chain.sent.length, 1, JSON.stringify(__w.get().note));
  assert.equal(await recoverTransactionAddress({ serializedTransaction: chain.sent[0] }), accounts[0]);
});
