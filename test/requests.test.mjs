// What a site can do to the approval window.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hashTypedData, recoverAddress, keccak256, erc20Abi, maxUint256, encodeFunctionData, parseAbi, parseTransaction, encodeAbiParameters } from 'viem';
import { load, ui, page, L, S, ev, toTabs, chain, RPC, sleep, server } from './fake-chrome.mjs';
import { showHidden, signInProblem, describeLocal } from '../src/core/requests.js';
import { permitLines as permitHtml } from '../src/core/permits.js';
import { fitsAsset } from '../src/core/bridge.js';
import * as AS from '../src/core/activity-status.js';

// the lines are html`` results (core/safe-html.js); the tests read their text
const permitLines = (t, most) => { const r = permitHtml(t, most); return { ...r, lines: r.lines.map(String) }; };

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });

// a document that is enough for the popup's own code to draw a string
const el = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k in t ? t[k] : (t[k] = k === 'dataset' || k === 'style' ? {} : k === 'innerHTML' || k === 'value' || k === 'textContent' ? '' : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : el())), set: (t, k, v) => { t[k] = v; return true; }, apply: () => el() });
const els = {};
globalThis.document = { getElementById: (i) => (els[i] = els[i] || el()), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: el, documentElement: el(), body: el(), head: el() };
globalThis.window = globalThis; globalThis.addEventListener = () => {}; globalThis.location = { search: '?approve=1', href: 'x' };
globalThis.MutationObserver = class { observe() {} }; globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
globalThis.close = () => {}; globalThis.requestAnimationFrame = () => 0;

await load('background.js', 'bg.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
chrome.runtime.sendMessage = async (m) => ui(m.action, m.args);
await load('popup.js', 'popup.mjs', [{ name: 'tap', setup(b) { b.onLoad({ filter: /popup\.js$/ }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8') + ';const __s=(f)=>(...a)=>String(f(...a));globalThis.__t={approveScreen:__s(approveScreen),describeHtml:__s(describeHtml),activityHtml:__s(activityHtml),unsure:__s((u)=>{view={name:"unsure",unsure:u};return screens.unsure();}),call,fail,look:()=>view,pxNote:__s(pxNote),set:(s)=>{st=s;},feed:(f)=>{feed=f;},px:(p)=>{px=p;}};', loader: 'js' })); } }]);
const me = (await ui('state')).accounts[0].address;
const pend = async () => Object.entries((await S.get('pending')).pending || {});
const first = async () => (await pend())[0][0];
const SITE = 'https://shop.example';
await page('c1', 'eth_requestAccounts', []);
await ui('resolve', { id: await first(), approve: true });
const to = '0x00000000000000000000000000000000000000AA';
const pay = (id, o) => page(id, 'eth_sendTransaction', [{ from: me, to, value: '0xde0b6b3a7640000' }], o);
const answers = (id) => toTabs.filter((x) => x.m.id === id && x.m.type === 'oys-rpc-result').map((x) => x.m);
const clean = async () => { for (const [id] of await pend()) await ui('resolve', { id, approve: false }); chain.sent.length = 0; toTabs.length = 0; chain.delay = 0; };
const screen = async () => { __t.set(await ui('state')); return __t.approveScreen(); };
const words = (h) => h.replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('closing the window while a transaction is being sent does not say "rejected" (W1a)', async () => {
  await clean(); chain.delay = 500;
  await pay('pay1');
  const going = ui('resolve', { id: await first(), approve: true });
  await sleep(250);
  await ev.winRemoved[0]((await S.get('windowId')).windowId);
  await going;
  assert.equal(chain.sent.length, 1);
  const a = answers('pay1');
  assert.equal(a.length, 1, 'one answer');
  assert.match(a[0].result, /^0x/, 'and it is the transaction');
});

test('closing the window rejects what nobody confirmed', async () => {
  await clean();
  await pay('pay1b'); await pay('pay1c');
  await ev.winRemoved[0]((await S.get('windowId')).windowId);
  assert.deepEqual([answers('pay1b')[0].error.code, answers('pay1c')[0].error.code, (await pend()).length], [4001, 4001, 0]);
});

test('one request confirmed in two windows is sent once (W1b)', async () => {
  for (const gap of [0, 200, 500, 800]) {
    await clean(); chain.onMethod = async () => sleep(120); chain.nonce = () => chain.sent.length;
    await pay(`two${gap}`);
    const id = await first();
    const [a, b] = await Promise.all([ui('resolve', { id, approve: true }), sleep(gap).then(() => ui('resolve', { id, approve: true }))]);
    assert.equal(chain.sent.length, 1, `${gap} ms apart`);
    assert.ok(a.result && !a.error && b.error, 'the second window is told');
  }
  chain.onMethod = null; chain.nonce = null;
});

test('a request that comes in while another one is being sent is kept (W1c)', async () => {
  await clean(); chain.delay = 400;
  await pay('pay3');
  const going = ui('resolve', { id: await first(), approve: true });
  await sleep(200);
  await pay('pay4');
  assert.equal((await ui('state')).pending.length, 1, 'the one being sent is not offered again');
  await going;
  const left = await pend();
  assert.deepEqual(left.map(([, p]) => p.reqId), ['pay4']);
});

test('a request the wallet was stopped in is not sent again and not called rejected', async () => {
  await clean();
  await pay('cut');
  const id = await first();
  const { pending } = await S.get('pending');
  pending[id].working = true; // what an earlier worker left behind
  await S.set({ pending });
  assert.match(words(await screen()), /interrupted.*may have been sent/);
  await ui('resolve', { id, approve: true });
  assert.equal(chain.sent.length, 0);
  assert.match(answers('cut')[0].error.message, /may have been sent/);
  assert.notEqual(answers('cut')[0].error.code, 4001);
});

test('a fee that more than doubled since the screen showed it is not signed; the request stays (W6)', async () => {
  await clean(); chain.gasPrice = 1000000000n;
  await pay('fee');
  const id = await first();
  const q = await ui('preview', { id });
  chain.gasPrice = 50000000000000000n;
  const r = await ui('resolve', { id, approve: true, maxFee: q.quote.maxFee });
  assert.match(r.error, /network fee went up/);
  assert.equal(chain.sent.length, 0);
  assert.equal((await ui('state')).pending.length, 1, 'still waiting');
  const q2 = await ui('preview', { id });
  await ui('resolve', { id, approve: true, maxFee: q2.quote.maxFee });
  const t = parseTransaction(chain.sent[0]);
  assert.ok(t.gas * (t.maxFeePerGas || t.gasPrice) <= 2n * BigInt(Math.ceil(Number(q2.quote.maxFee) * 1e18)));
  chain.gasPrice = 1000000000n;
});

const EIP = [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }];
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F';
const BAD = '0xbadbadbadbadbadbadbadbadbadbadbadbadbad0';
const typed = (t, o) => page(`t${Math.random()}`, 'eth_signTypedData_v4', [me, typeof t === 'string' ? t : JSON.stringify(t)], o);

test('every permission of a batch is named, the unlimited one first (W3a)', async () => {
  await clean();
  const details = [...Array(6)].map((_, i) => ({ token: '0x' + String(i + 1).repeat(40), amount: '1', expiration: '1900000000', nonce: 0 }));
  details.push({ token: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', amount: (2n ** 160n - 1n).toString(), expiration: '281474976710655', nonce: 0 });
  await typed({ types: { EIP712Domain: EIP.filter((x) => x.name !== 'version'), PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, { name: 'spender', type: 'address' }, { name: 'sigDeadline', type: 'uint256' }], PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }] }, primaryType: 'PermitBatch', domain: { name: 'Permit2', chainId: 69797, verifyingContract: '0x000000000022D473030F116dDEE9F6B43aC78BA3' }, message: { details, spender: BAD, sigDeadline: '1900000000' } });
  const w = words(await screen());
  assert.match(w, /7 permissions in one signature: Lets 0xbad\w+ take an unlimited amount of the token 0xA0b86991\w+ without an end date\./);
});

// the types a message names, as a site sends them: every field of the message at the top, plain values inside
const typedAs = (t) => ({ ...t, types: { [t.primaryType]: Object.keys(t.message).map((name) => ({ name, type: Array.isArray(t.message[name]) ? 'Item[]' : t.message[name] && typeof t.message[name] === 'object' ? 'Item' : 'uint256' })),
  Item: [...new Set(Object.values(t.message).flatMap((v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v] : [])).flatMap((x) => (x && typeof x === 'object' ? Object.keys(x) : [])))].map((name) => ({ name, type: 'uint256' })) } });
const permitLinesOf = (t, most) => permitLines(typedAs(t), most);
test('the DAI form of a permit reads "unlimited" (W3b); other forms are read too', () => {
  const permitLines = permitLinesOf;
  const d = { domain: { verifyingContract: DAI }, primaryType: 'Permit', message: { holder: me, spender: BAD, nonce: 0, expiry: 0, allowed: true } };
  assert.match(permitLines(d).lines[0], /unlimited amount/);
  assert.match(permitLines({ ...d, message: { ...d.message, allowed: false } }).lines[0], /Takes back/);
  const tf = { primaryType: 'PermitBatchTransferFrom', domain: {}, message: { permitted: [{ token: DAI, amount: '5' }, { token: BAD, amount: 2n ** 256n - 1n }], spender: BAD, deadline: 1 } };
  assert.equal(permitLines(tf).lines.length, 2);
  assert.match(permitLines(tf).lines[0], /unlimited/);
  assert.match(permitLines({ primaryType: 'SafeTx', domain: { verifyingContract: DAI }, message: { to: BAD, value: '9', operation: 1 } }).lines[1], /delegatecall/);
  assert.match(permitLines({ primaryType: 'PermitBatch', domain: {}, message: { details: [null], spender: BAD } }).lines[0], /cannot read/);
  assert.equal(permitLines({ primaryType: 'PermitBatch', domain: {}, message: { details: Array(60).fill({ token: DAI, amount: '1' }), spender: BAD } }).more, 20);
});

test('calls that give something away have words at once, also when the RPC refuses the symbol (W3c, W3d)', async () => {
  await clean();
  const abi = parseAbi(['function increaseAllowance(address,uint256)', 'function approve(address,uint256)', 'function approve(address,address,uint160,uint48)', 'function safeTransferFrom(address,address,uint256)', 'function transferFrom(address,address,uint256)', 'function frob(uint256)']);
  const e = (functionName, args) => encodeFunctionData({ abi, functionName, args });
  const MAX = 2n ** 256n - 1n, TOK = '0x' + '5'.repeat(40);
  chain.call = () => ({ error: { code: 3, message: 'execution reverted' } });
  chain.delay = 0;
  for (const [data, want] of [
    [e('increaseAllowance', [BAD, MAX]), /spend an unlimited amount/], [e('approve', [BAD, MAX]), /spend an unlimited amount/],
    [e('approve', [TOK, BAD, 2n ** 160n - 1n, 2 ** 48 - 1]), /spend an unlimited amount/], [e('safeTransferFrom', [me, BAD, 7n]), /This sends NFT number 7/],
    [e('transferFrom', [BAD, to, 5n]), /Taken from 0xbad/i], [e('frob', [5n]), /in a way the wallet does not know/],
  ]) {
    const t = Date.now();
    await page(`d${Math.random()}`, 'eth_sendTransaction', [{ from: me, to: TOK, data }]);
    const h = await screen();
    assert.ok(Date.now() - t < 900);
    assert.match(words(h), want);
    assert.ok(h.includes(data), 'the whole data can be opened');
    const p = await ui('preview', { id: await first() });
    if (!/frob|know/.test(String(want))) assert.ok(p.describe, 'words stay without the token');
    await clean();
  }
  chain.call = () => '0x';
});

test('approve of an NFT collection names the NFT, not an amount', async () => {
  await clean();
  chain.call = (c) => ((c.data || c.input).startsWith('0x01ffc9a7') ? encodeAbiParameters([{ type: 'bool' }], [true]) : { error: { code: 3, message: 'execution reverted' } });
  await page('nft', 'eth_sendTransaction', [{ from: me, to: '0x' + '7'.repeat(40), data: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), args: [BAD, 12n] }) }]);
  __t.set(await ui('state'));
  assert.match(words(__t.describeHtml((await ui('preview', { id: await first() })).describe)), /take NFT number 12/);
  chain.call = () => '0x';
});

const siwe = (host) => `${host} wants you to sign in with your Ethereum account:\n${me}\n\nSign in.\n\nURI: https://${host}\nVersion: 1\nChain ID: 69797\nNonce: abcdefgh12345678\nIssued At: 2026-12-21T00:00:00Z`;
test('a sign-in text of another site: refused for OysBio, said in red for others (W4)', async () => {
  await clean();
  const r = await page('s1', 'personal_sign', [siwe('oys.bio'), me]);
  assert.equal(r.error.code, 4100);
  assert.match(r.error.message, /signs in to oys\.bio, but shop\.example asked/);
  assert.equal((await pend()).length, 0);
  for (const h of ['explorer.oys.bio', 'https://oys.bio', 'OYS.BIO', 'oys.bio:443']) assert.ok((await page('s1b', 'personal_sign', [siwe(h), me])).error, h);
  await page('s2', 'personal_sign', [siwe('bank.example'), me]);
  assert.match(words(await screen()), /signs in to bank\.example , but shop\.example asks for it/);
  await clean();
  await page('s3', 'personal_sign', [siwe('shop.example'), me]);
  assert.doesNotMatch(await screen(), /signin-warn/);
  assert.equal(signInProblem(siwe('localhost:5173'), 'http://localhost:5173'), null);
  assert.equal(signInProblem('Hello', SITE), null);
  assert.ok(signInProblem(`${'\n'.repeat(200)}${siwe('oys.bio')}`, SITE).refuse);
  assert.ok(signInProblem(siwe('oys.bio'), 'https://oys.bio.evil.example').refuse);
  await clean();
});

test('the chain in the signature is the one on the screen, and the site\'s own domain fields are signed (W5)', async () => {
  await clean();
  const base = { types: { EIP712Domain: EIP, Order: [{ name: 'a', type: 'uint256' }] }, primaryType: 'Order', domain: { name: 'Shop', version: '1', chainId: '69797', verifyingContract: DAI }, message: { a: '5' } };
  await typed(base);
  const sig = (await ui('resolve', { id: await first(), approve: true })).result;
  assert.equal(await recoverAddress({ hash: hashTypedData({ ...base, domain: { ...base.domain, chainId: 69797 } }), signature: sig }), me);
  const few = { ...base, types: { ...base.types, EIP712Domain: [EIP[0], EIP[2]] }, domain: { name: 'Shop', version: '1', chainId: 69797 } };
  await typed(few);
  const s2 = (await ui('resolve', { id: await first(), approve: true })).result;
  assert.equal(await recoverAddress({ hash: hashTypedData({ ...few, domain: { name: 'Shop', chainId: 69797 } }), signature: s2 }), me);
  assert.match((await typed({ ...base, domain: { name: 'Shop', chainId: 69797 } })).error.message, /lists "version" in its domain/);
  const bare = { ...base, types: { ...base.types, EIP712Domain: [EIP[0]] } };
  await typed(bare);
  assert.match(words(await screen()), /Chain Not named: this signature may count on every network/);
  await clean();
});

test('only what is signed is shown, and hidden characters are marked (W10)', async () => {
  await clean();
  await typed({ types: { EIP712Domain: EIP, Login: [{ name: 'spender', type: 'address' }, { name: 'note', type: 'string' }] }, primaryType: 'Login', domain: { name: 'Uni\u3164swap', version: '1', chainId: 69797, verifyingContract: DAI }, message: { _note: 'This only signs you in', spender: BAD, note: 'pay\u202eme' } });
  const h = await screen();
  assert.doesNotMatch(h, /This only signs you in/);
  assert.match(words(h), /added 1 field that the signature does not cover: _note/);
  assert.match(h, /pay\[U\+202E\]me/);
  assert.match(h, /Uni\[U\+3164\]swap/);
  await clean();
  for (const c of ['\u061c', '\u00ad', '\u034f', '\u180e', '\u3164', '\u115f', '\u2800', '\u2028', '\u{E0041}', '\ufe0f', '\u200b', '\u2066']) assert.ok(showHidden(`pay${c}me`).hidden, c.codePointAt(0).toString(16));
  for (const ok of ['I ❤️ OYS', '👨‍👩‍👧 family', '1️⃣ first', 'héllo 日本語', 'line\nbreak\ttab']) assert.deepEqual(showHidden(ok), { text: ok, hidden: false });
});

test('a waiting transaction keeps only what the wallet reads, and a call in capitals has its words (internal review 21 December 2026: L7, M4)', async () => {
  await clean();
  const data = encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), functionName: 'approve', args: [BAD, 2n ** 256n - 1n] });
  await page('caps', 'eth_sendTransaction', [{ from: me, to: DAI, data: '0x' + data.slice(2).toUpperCase(), junk: 'x'.repeat(1000000), accessList: [] }]);
  const [[, p]] = await pend();
  assert.deepEqual(Object.keys(p.payload.tx).sort(), ['data', 'from', 'to']);
  assert.ok(JSON.stringify(p).length < 3000, `${JSON.stringify(p).length} characters stored`);
  assert.equal(p.payload.what && p.payload.what.action, 'approve');
  assert.equal(p.payload.what.unlimited, true);
  assert.match(words(await screen()), /unlimited/);
  await clean();
});

test('a request that cannot be read is refused, and never blocks the window (W7)', async () => {
  await clean();
  const batch = { types: { EIP712Domain: EIP.slice(0, 1), PermitBatch: [{ name: 'details', type: 'D[]' }], D: [{ name: 'amount', type: 'uint160' }] }, primaryType: 'PermitBatch', domain: { name: 'x' }, message: { details: [null] } };
  assert.ok((await typed(batch)).error);
  assert.match((await typed(JSON.stringify({ ...batch, message: { details: [{ amount: 'x'.repeat(300000) }] } }))).error.message, /too long/);
  assert.ok((await typed({ ...batch, types: { PermitBatch: 'x' } })).error);
  assert.ok((await typed({ ...batch, primaryType: 'constructor' })).error);
  assert.equal((await pend()).length, 0);
  await ui('lock');
  assert.match((await page('bad', 'eth_sendTransaction', [{ from: me, to, value: 'zz' }])).error.message, /Invalid value/);
  assert.match((await page('bad2', 'eth_sendTransaction', [{ from: me, to, data: '0x' + '00'.repeat(300000) }])).error.message, /too long/);
  await ui('unlock', { password: 'a-long-password-1' });
  await S.set({ pending: { x: { kind: 'tx', origin: SITE, tabId: 7, documentId: 'doc1', reqId: 'r', payload: { tx: { value: 'zz' }, network: (await ui('state')).network.key }, at: 1 } } });
  assert.match(words(await screen()), /This request cannot be read .* Reject$/);
  await clean();
});

test('storage is closed to content scripts (W8)', () => assert.equal(L.level, 'TRUSTED_CONTEXTS'));

test('bridge recipients with a typing error are refused (W9)', () => {
  const evm = { evm: true }, tron = { id: 'tron-usdt' }, doge = { id: 'doge' };
  assert.ok(fitsAsset(DAI, evm) && fitsAsset(DAI.toLowerCase(), evm) && !fitsAsset(DAI.replace('6B1', '6b1'), evm));
  assert.ok(fitsAsset('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', tron) && !fitsAsset('TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u', tron));
  assert.ok(fitsAsset('DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', doge) && !fitsAsset('DH5yaieqoZN36fDVciNyRueRGvGLR3mr7M', doge));
});

test('only the signed fields choose the words (internal review 21 December 2026: M3, L8)', () => {
  const PERMIT = [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }];
  const usdc = { types: { Permit: PERMIT }, domain: { verifyingContract: DAI }, primaryType: 'Permit', message: { owner: me, spender: BAD, value: (2n ** 256n - 1n).toString(), nonce: 0, deadline: 1900000000, allowed: false } };
  const w = permitLines(usdc).lines.join(' ');
  assert.match(w, /unlimited amount/, 'the unlimited permit that is signed');
  assert.doesNotMatch(w, /Takes back/, 'not the field that is not signed');
  assert.deepEqual(permitLines({ ...usdc, types: undefined }).lines, [], 'no types: nothing is known');
  // a struct inside: a field that its type does not name is not read either
  const batch = { types: { PermitBatch: [{ name: 'details', type: 'D[]' }, { name: 'spender', type: 'address' }], D: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }] },
    domain: {}, primaryType: 'PermitBatch', message: { spender: BAD, details: [{ token: DAI, amount: '1', expiration: 1, amountShown: '0' }] } };
  assert.match(permitLines(batch).lines[0], /<b>1<\/b>/);
  // a Seaport order names both ends of a price that moves
  const OFFER = [{ name: 'token', type: 'address' }, { name: 'identifierOrCriteria', type: 'uint256' }, { name: 'startAmount', type: 'uint256' }, { name: 'endAmount', type: 'uint256' }];
  const order = { types: { OrderComponents: [{ name: 'offer', type: 'O[]' }, { name: 'consideration', type: 'O[]' }, { name: 'endTime', type: 'uint256' }], O: OFFER }, domain: {}, primaryType: 'OrderComponents',
    message: { offer: [{ token: DAI, identifierOrCriteria: 0, startAmount: '1000000000000', endAmount: '1' }], consideration: [], endTime: 1 } };
  assert.match(permitLines(order).lines[0], /1000000000000<\/b> \(smallest units\) at the start and <b>1<\/b>/);
});

test('a call written in capitals has the same words (internal review 21 December 2026: M4)', () => {
  const data = encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), functionName: 'approve', args: [BAD, 2n ** 256n - 1n] });
  const up = '0x' + data.slice(2).toUpperCase();
  const a = describeLocal({ to: DAI, data }), b = describeLocal({ to: DAI, data: up });
  assert.ok(a && b && b.action === 'approve' && b.unlimited === true);
  assert.deepEqual(b, a);
});

test('calls nobody knows get no words, and broken data does not throw', () => {
  assert.equal(describeLocal({ to: DAI, data: '0xa9059cbb' }), null);
  assert.equal(describeLocal({ to: DAI, data: '0x12345678' + '0'.repeat(64) }), null);
  assert.equal(describeLocal({ data: '0x6001' }), null);
});

test('CL5: an unlimited permission at place 1001 of a batch is named first', () => {
  const details = [...Array(1000).fill({ token: DAI, amount: '1', expiration: 1, nonce: 0 }), { token: BAD, amount: (2n ** 160n - 1n).toString(), expiration: 1, nonce: 0 }];
  const t = { types: { PermitBatch: [{ name: 'details', type: 'PermitDetails[]' }, { name: 'spender', type: 'address' }], PermitDetails: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint160' }, { name: 'expiration', type: 'uint48' }, { name: 'nonce', type: 'uint48' }] },
    primaryType: 'PermitBatch', domain: {}, message: { details, spender: BAD } };
  const r = permitLines(t);
  assert.match(r.lines[0], /unlimited/);
  assert.equal(r.lines.length + r.more, 1001);
});

test('CI6: a Seaport offer says which items: one NFT, any of a group, any of the collection, or a token', () => {
  const OFFER = [{ name: 'itemType', type: 'uint8' }, { name: 'token', type: 'address' }, { name: 'identifierOrCriteria', type: 'uint256' }, { name: 'startAmount', type: 'uint256' }, { name: 'endAmount', type: 'uint256' }];
  const order = (offer) => ({ types: { OrderComponents: [{ name: 'offer', type: 'O[]' }, { name: 'consideration', type: 'O[]' }], O: OFFER }, domain: {}, primaryType: 'OrderComponents', message: { offer, consideration: [] } });
  assert.match(permitLines(order([{ itemType: 4, token: BAD, identifierOrCriteria: 0, startAmount: 1, endAmount: 1 }])).lines[0], /any item of this collection/);
  assert.match(permitLines(order([{ itemType: 5, token: BAD, identifierOrCriteria: 77, startAmount: 1, endAmount: 1 }])).lines[0], /any item of the group 77/);
  assert.match(permitLines(order([{ itemType: 2, token: BAD, identifierOrCriteria: 7, startAmount: 1, endAmount: 1 }])).lines[0], /number 7\./);
  assert.doesNotMatch(permitLines(order([{ itemType: 1, token: DAI, identifierOrCriteria: 0, startAmount: 5, endAmount: 5 }])).lines[0], /number|group/);
});

test('CL6: a lying RPC cannot turn a huge approve into "take NFT number"', async () => {
  await clean();
  chain.call = (c) => ((c.data || c.input).startsWith('0x01ffc9a7') ? encodeAbiParameters([{ type: 'bool' }], [true]) : { error: { code: 3, message: 'execution reverted' } });
  await page('nft-big', 'eth_sendTransaction', [{ from: me, to: '0x' + '7'.repeat(40), data: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), args: [BAD, 2n ** 254n] }) }]);
  __t.set(await ui('state'));
  assert.doesNotMatch(words(__t.describeHtml((await ui('preview', { id: await first() })).describe)), /NFT number/);
  chain.call = () => '0x';
  await clean();
});

test('CI5: a request with two different data fields is refused', async () => {
  await clean();
  const r = await page('two', 'eth_sendTransaction', [{ from: me, to: DAI, data: '', input: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), args: [BAD, 1n] }) }]);
  assert.match(JSON.stringify(r), /two different data fields/);
  assert.equal(chain.sent.length, 0);
  await clean();
});

test('CL7: without a shown fee, the price of gas when the screen was read bounds what is signed', async () => {
  await clean(); chain.gasPrice = 1000000000n;
  await pay('price');
  const id = await first();
  chain.gasPrice = 50000000000000000n;
  const r = await ui('resolve', { id, approve: true, priceAt: '1000000000' });
  assert.match(r.error, /price of gas went up/);
  assert.equal(chain.sent.length, 0);
  chain.gasPrice = 1000000000n;
  await ui('resolve', { id, approve: true, priceAt: '1000000000' });
  assert.equal(chain.sent.length, 1);
  await clean();
});

test('WC2/WC8: a control character does not hide a sign-in text for another site; odd hex is refused', async () => {
  await clean();
  const r = await page('w2', 'personal_sign', [siwe('oys.bio') + '\x7f', me]);
  assert.ok(r.error, 'DEL in the text must not skip the check for the sites of OysBio');
  assert.equal((await pend()).length, 0);
  await page('w2b', 'personal_sign', [siwe('bank.example') + '\x7f', me]);
  assert.match(words(await screen()), /signs in to bank\.example , but shop\.example asks for it/);
  await clean();
  const odd = await page('w8', 'personal_sign', ['0xabc', me]);
  assert.ok(odd.error && /odd number/.test(odd.error.message || ''));
  assert.equal((await pend()).length, 0);
  await clean();
});

test('WC6: every order inside a Seaport BulkOrder gets words', () => {
  const OFFER = [{ name: 'token', type: 'address' }, { name: 'identifierOrCriteria', type: 'uint256' }, { name: 'startAmount', type: 'uint256' }, { name: 'endAmount', type: 'uint256' }];
  const types = { BulkOrder: [{ name: 'tree', type: 'OrderComponents[2][2]' }], OrderComponents: [{ name: 'offer', type: 'O[]' }, { name: 'consideration', type: 'O[]' }, { name: 'endTime', type: 'uint256' }], O: OFFER };
  const o = (n) => ({ offer: [{ token: DAI, identifierOrCriteria: 0, startAmount: String(n), endAmount: String(n) }], consideration: [], endTime: 1 });
  const empty = { offer: [], consideration: [], endTime: 0 };
  const t = { types, domain: {}, primaryType: 'BulkOrder', message: { tree: [[o(111), o(222)], [o(333), empty]] } };
  const r = permitLines(t);
  const text = r.lines.join(' ');
  for (const n of ['111', '222', '333']) assert.match(text, new RegExp(`<b>${n}</b>`));
  assert.equal(r.lines.length, 6); // three orders, an offer line and an end line each; the empty padding says nothing
});

test('WC1/WC3/WC4/WC5: the approval window is no use of the wallet; a hash that decodes is still a hash; no Confirm without a fee limit', () => {
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  const pop = fs.readFileSync(new URL('../src/popup.js', import.meta.url), 'utf8');
  assert.match(bg, /new Set\(\['inboxRead', 'inboxList', 'pvRead', 'peek', 'closing', 'preview', 'activityCheck'\]\)/); // 0.10.20: reading receipts is passive too
  assert.match(pop, /call\(approveMode \? 'peek' : 'state'\)/);
  assert.match(pop, /const feeRead = \(id\) => \{[^}]*feeShown\.maxFee != null/);
  // the hash test: text that decodes only with U+FFFD is not readable text
  const hashRe = /^0x[0-9a-fA-F]{64}$/, ascii = /^[\x09\x0a\x0d\x20-\x7e]*$/;
  assert.ok(hashRe.test('0x' + 'ab'.repeat(32)) && !ascii.test('\ufffd\ufffd'));
  assert.match(pop, /\(p\.payload\.text == null \|\| !\/\^\[\\x09\\x0a\\x0d\\x20-\\x7e\]\*\$\/\.test\(p\.payload\.text\)\)/);
});

test('WC9: a page with an opaque origin (sandboxed frame) is not taken for the site of its URL', async () => {
  await clean();
  const r = await new Promise((res) => ev.message[0]({ type: 'oys-rpc', id: 'o1', method: 'eth_requestAccounts', params: [] }, { id: 'ext', url: 'https://shop.example/', origin: 'null', tab: { id: 1 }, documentId: 'd' }, res));
  assert.ok(r && r.error, 'refused');
  assert.equal((await pend()).length, 0);
  await clean();
});

test('WP2: send, swap and revoke refuse when the account the window showed is not the account of the wallet', async () => {
  const other = '0x00000000000000000000000000000000000000a1';
  for (const [action, args] of [['send', { to: other, amount: '0.001' }], ['swap', { amount: '1' }], ['revoke', { kind: 'token', token: DAI, spender: BAD }]]) {
    const r = await ui(action, { from: other, ...args });
    assert.match(r.error || '', /account changed in another window/, action);
  }
  assert.equal(chain.sent.length, 0);
});

test('QR1/QR2: what is signed reaches the RPC only in eth_sendRawTransaction, and the RPC cannot change nonce, chain or fees', async () => {
  await clean();
  const marker = 'c0ffee' + 'ab'.repeat(200) + 'feed';
  const seen = [];
  chain.onMethod = async (m) => { seen.push(m); };
  chain.nonce = () => 41;
  try {
    // gas given, as the quantum vault sends it: nothing needs the calldata before the broadcast
    await page('qr1', 'eth_sendTransaction', [{ from: me, to, value: '0x0', gas: '0x30d40', data: '0x' + marker }]);
    await ui('resolve', { id: await first(), approve: true });
    for (let i = 0; i < 50 && !chain.sent.length; i++) await sleep(20);
    assert.equal(chain.sent.length, 1);
    const carrying = seen.filter((m) => JSON.stringify(m.params || []).toLowerCase().includes(marker));
    assert.deepEqual(carrying.map((m) => m.method), ['eth_sendRawTransaction'], 'the calldata went nowhere else');
    assert.ok(!seen.some((m) => m.method === 'eth_fillTransaction' || m.method === 'eth_sendTransaction' || m.method === 'eth_signTransaction'), 'no fill by the RPC');
    const tx = parseTransaction(chain.sent[0]);
    assert.equal(tx.nonce, 41, 'the pending nonce');
    assert.equal(tx.chainId, 0x110a5, 'the chain of the wallet');
    assert.equal(tx.gas, 0x30d40n);
    assert.equal(tx.to.toLowerCase(), to.toLowerCase());
    // the hash given to the site is the hash of what was signed, not the RPC's answer
    const a = answers('qr1');
    assert.equal(a[0].result, (await import('viem')).keccak256(chain.sent[0]));
    const nonceAsk = seen.find((m) => m.method === 'eth_getTransactionCount');
    assert.equal(nonceAsk.params[1], 'pending');
  } finally {
    chain.onMethod = null; chain.nonce = null;
    await clean();
  }
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  assert.doesNotMatch(bg, /createWalletClient|\.sendTransaction\(/, 'one send path, signed in the wallet');
});

test('OYS-901: a private deposit without the fee its page showed is refused; chat and Add check it too', async () => {
  await clean();
  const r = await ui('pvAdd', { network: 'testnet', owner: me, value: '1000000000000000000' });
  assert.match(r.error || '', /Review the network fee first\. Nothing was sent\./);
  const r2 = await ui('pvAdd', { network: 'testnet', owner: me, value: '1000000000000000000', maxFee: 'lots' });
  assert.match(r2.error || '', /Review the network fee first/);
  assert.equal(chain.sent.length, 0);
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  for (const a of ['pvAdd', 'ctSend', 'privateAdd']) {
    const body = bg.slice(bg.indexOf(`  async ${a}(args) {`), bg.indexOf('\n  },', bg.indexOf(`  async ${a}(args) {`)));
    assert.match(body, /const [^;]*shown = needShownFee\(args\.maxFee\)[\s\S]*sendFrom\([^;]*, shown\)/, `${a} sends only with the shown fee`);
  }
  for (const [f, a] of [['private/wallet.js', 'ctSend'], ['private/wallet.js', 'pvAdd'], ['popup.js', 'privateAdd']]) {
    const s = fs.readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
    assert.match(s, new RegExp(`'${a}', \\{[^}]*maxFee: [\\w.]+\\.maxFee`), `${f} passes the fee it showed to ${a}`);
  }
});

test('OYS-908: when the prices cannot be read, the last answer comes back marked as old, with the time it was read', async () => {
  const real = globalThis.fetch, realNow = Date.now;
  let down = false;
  globalThis.fetch = async (u, o) => {
    if (!String(u).includes('/prices')) return real(u, o);
    if (down) throw new Error('offline');
    return new Response(JSON.stringify({ source: 'market', stale: false, updatedAt: 1, fiat: { usd: 1 }, assets: { oys: { usd: 0.3 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  try {
    const fresh = await ui('prices');
    assert.equal(fresh.stale, false);
    assert.ok(fresh.readAt > 0);
    down = true;
    const t0 = realNow();
    Date.now = () => t0 + 120000;
    const old = await ui('prices');
    assert.equal(old.stale, true, 'marked as old');
    assert.equal(old.readAt, fresh.readAt, 'with the time it was read');
    assert.deepEqual(old.assets, fresh.assets);
  } finally { globalThis.fetch = real; Date.now = realNow; }
  const pop = fs.readFileSync(new URL('../src/popup.js', import.meta.url), 'utf8');
  assert.match(pop, /function pxNote\(\) \{[^]*?px\.stale && px\.readAt \? `, read \$\{new Date\(px\.readAt\)[^]*?may be out of date/);
  assert.doesNotMatch(pop, /px\.stale \? ', may be out of date' : ''/, 'every price line goes through pxNote');
});

test('OYS-909: after an approval, the bridge transfer is bounded by its own shown fee', () => {
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  const prep = bg.slice(bg.indexOf('  async bridgePrepare(args) {'), bg.indexOf('  async bridgeConfirm('));
  const conf = bg.slice(bg.indexOf('  async bridgeConfirm('), bg.indexOf('const job = {', bg.indexOf('  async bridgeConfirm(')));
  assert.match(prep, /fee\.transferMaxFee = /);
  assert.match(prep, /transferMaxFee: fee && fee\.transferMaxFee/);
  assert.match(conf, /const transferCap = saved\.ofApprove \? saved\.transferMaxFee : saved\.maxFee;/);
  assert.match(conf, /if \(!SHOWN_FEE\.test\(String\(transferCap \?\? ''\)\)\) throw/);
  assert.match(conf, /value: BigInt\(p\.tx\.value\) \}, transferCap, saved\.priceAt\)/);
  assert.doesNotMatch(conf, /ofApprove \? undefined/, 'no transfer without a cap');
  assert.match(fs.readFileSync(new URL('../src/popup.js', import.meta.url), 'utf8'), /fee\.transferMaxFee \? html` for the approval, then at most/);
});

test('OYS-910: a token transfer always shows the token contract, also when its symbol was read', async () => {
  __t.set(await ui('state'));
  const TOK = '0x' + '7'.repeat(40);
  for (const d of [{ action: 'transfer', token: { symbol: 'USDC', decimals: 6 }, tokenAddress: TOK, to, amount: '1000000' }, { action: 'transfer', tokenAddress: TOK, to, amount: '5' }, { action: 'transfer', nft: true, token: { symbol: 'ART', decimals: 0 }, tokenAddress: TOK, to, amount: '3' }]) {
    const h = words(__t.describeHtml(d));
    assert.ok(h.includes(TOK), h);
  }
  assert.match(words(__t.describeHtml({ action: 'transfer', token: { symbol: 'USDC', decimals: 6 }, tokenAddress: TOK, to, amount: '1000000' })), /Send 1 USDC .*token 0x7{40}/);
});

test('E2 (audit 25 Dec 2026): a Safe approval asked on another network says so on screen and cannot be confirmed', async () => {
  await clean();
  const s = await ui('state');
  const other = s.networks.find((n) => (n.key === 'mainnet' || n.key === 'testnet') && n.key !== s.network.key);
  assert.ok(other, 'the other OysBio network is listed');
  const text = { title: 'Approve this Safe transaction on chain', body: 'b', yes: 'Approve on chain', no: 'Cancel' };
  const safe = (reqId, network) => ({ kind: 'pqSafe', origin: SITE, tabId: 7, documentId: 'doc1', reqId, payload: { network, who: me.toLowerCase(), safe: '0x' + '5'.repeat(40), safeTxHash: '0x' + '6'.repeat(64), data: '0x', shown: null, fee: '0.001', text }, at: 1 });
  // asked on the other network: the note that locks Approve, and the network it was asked on
  await S.set({ pending: { e2a: safe('e2-away', other.key) } });
  let h = await screen();
  assert.ok(h.includes('id="moved"'), 'the moved note is shown (it keeps Approve disabled)');
  assert.ok(words(h).includes(`this request was made on ${other.name}`), words(h));
  assert.ok(h.includes(`id="pq-safe-net">${other.name}<`), 'the Safe screen names the network of the request');
  await ui('resolve', { id: 'e2a', approve: true, maxFee: '0.001' });
  assert.match(answers('e2-away')[0].error.message, /changed network after this request/);
  assert.equal(chain.sent.length, 0, 'nothing was sent');
  // asked on the network the wallet is on: no note, and the network is shown
  await S.set({ pending: { e2b: safe('e2-here', s.network.key) } });
  h = await screen();
  assert.ok(!h.includes('id="moved"'), 'no moved note on the same network');
  assert.ok(h.includes(`id="pq-safe-net">${s.network.name}<`));
  await clean();
});

// a transaction the RPC took is pending until the receipt of its network says more
const TX = (n) => '0x' + String(n).padStart(64, 'b');
const BLOCK = { blockHash: '0x' + '1'.repeat(64), blockNumber: '0x11' };
const T0 = 1_800_000_000_000;

test('activity (0.10.20): a pending entry becomes confirmed (status 1) or failed (status 0) by its receipt', async () => {
  const list = [{ hash: TX(1), network: 'x', at: T0 - 1000, status: 'pending' }, { hash: TX(2), network: 'x', at: T0 - 2000, status: 'pending' }];
  const rc = { [TX(1)]: { ...BLOCK, status: '0x1' }, [TX(2)]: { ...BLOCK, status: '0x0' } };
  const out = AS.withChanges(list, await AS.lookUp(list, async (e) => rc[e.hash], { now: T0 }));
  assert.deepEqual(out.map((e) => AS.activityState(e, T0)), ['confirmed', 'failed']);
  assert.deepEqual(AS.dueEntries(out, T0), [], 'nothing is asked again');
  assert.equal(AS.receiptState({ blockHash: null, blockNumber: null, status: null }), null, 'a receipt outside a block is no answer');
});

test('activity (0.10.20): without a receipt it stays pending for an hour, then reads "Not confirmed" (never "Failed"), after one last look', async () => {
  const e = { hash: TX(3), network: 'x', at: T0 - 5 * 60_000, status: 'pending' };
  let asked = 0;
  const none = async () => { asked++; return null; };
  let out = AS.withChanges([e], await AS.lookUp([e], none, { now: T0 }));
  assert.deepEqual([AS.activityState(out[0], T0), asked, out[0].late], ['pending', 1, undefined]);
  const later = e.at + AS.LOOK_FOR;
  assert.equal(AS.activityState(out[0], later), 'unconfirmed');
  out = AS.withChanges(out, await AS.lookUp(out, none, { now: later }));
  assert.deepEqual([asked, out[0].late, out[0].status], [2, true, 'pending'], 'the last look is spent');
  out = AS.withChanges(out, await AS.lookUp(out, none, { now: later + 3_600_000 }));
  assert.equal(asked, 2, 'and it is not asked again and again');
  assert.equal(AS.activityState(out[0], later + 3_600_000), 'unconfirmed');
  // the last look still takes a receipt that came late
  const f = { ...e, hash: TX(4) };
  const got = AS.withChanges([f], await AS.lookUp([f], async () => ({ ...BLOCK, status: '0x1' }), { now: later }));
  assert.equal(AS.activityState(got[0], later), 'confirmed');
});

test('activity (0.10.20): entries of older versions (no status) read as sent and are never looked up; a silent RPC leaves pending without throwing', async () => {
  const old = { hash: TX(5), network: 'x', at: T0 - 1000, to, value: '1', data: false };
  let asked = 0;
  assert.equal(AS.activityState(old, T0), 'sent');
  assert.equal(AS.activityState(old, T0 + 86_400_000), 'sent', 'never pending, never not confirmed');
  assert.equal((await AS.lookUp([old], async () => { asked++; return null; }, { now: T0 })).size, 0);
  assert.equal(asked, 0);
  // five pending: three receipts per look, the one the popup waits for first; an RPC error changes nothing and throws nothing
  const list = [0, 1, 2, 3, 4].map((i) => ({ hash: TX(10 + i), network: 'x', at: T0 - i * 1000, status: 'pending' }));
  const seen = [];
  const ch = await AS.lookUp(list, async (e) => { seen.push(e.hash); throw new Error('request timed out'); }, { now: T0, first: TX(14) });
  assert.deepEqual([ch.size, seen.length, seen[0]], [0, AS.LOOKS_AT_ONCE, TX(14)]);
  assert.deepEqual(AS.withChanges(list, ch), list);
  // an entry written while a look was out is kept
  const ok = await AS.lookUp(list, async () => ({ ...BLOCK, status: '0x1' }), { now: T0 });
  const out = AS.withChanges([{ hash: TX(20), network: 'x', at: T0, status: 'pending' }, ...list], ok);
  assert.deepEqual([out.length, out[0].status, out.filter((x) => x.status === 'confirmed').length], [6, 'pending', 3]);
});

test('activity (0.10.20): the background records a send as pending and reads its receipt through the RPC of its network', async () => {
  await clean();
  const prev = chain.answer;
  const rc = new Map();
  let reads = 0;
  chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' ? (reads++, rc.has(m.params[0]) ? rc.get(m.params[0]) : null) : prev ? prev(m) : undefined);
  chain.nonce = () => chain.sent.length; // a nonce of its own for every send, so every transaction has a hash of its own
  try {
    await L.set({ activity: [] });
    const send = async (id) => { await pay(id); await ui('resolve', { id: await first(), approve: true }); return answers(id)[0].result; };
    const h1 = await send('act1');
    assert.equal(chain.sent.length, 1);
    const at = async () => (await L.get('activity')).activity;
    assert.deepEqual([(await at())[0].hash, (await at())[0].status], [h1, 'pending'], 'written pending when the RPC took it');
    let r = await ui('activityCheck', { hash: h1 });
    assert.deepEqual([r.ok, r.state, reads], [true, 'pending', 1], 'no receipt yet: still pending');
    rc.set(h1, { ...BLOCK, status: '0x1', transactionHash: h1 });
    r = await ui('activityCheck', { hash: h1 });
    assert.equal(r.state, 'confirmed');
    assert.equal(r.activity.find((t) => t.hash === h1).status, 'confirmed', 'the list the popup gets says so');
    const h2 = await send('act2'); // no clean() in between: every send gets a hash of its own
    rc.set(h2, { ...BLOCK, status: '0x0', transactionHash: h2 });
    assert.equal((await ui('activityCheck', { hash: h2 })).state, 'failed');
    // the RPC answers with an error: pending, and the popup gets an answer, not an error
    const h3 = await send('act3');
    assert.equal(new Set([h1, h2, h3]).size, 3);
    chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' ? (reads++, { error: { code: -32000, message: 'busy' } }) : prev ? prev(m) : undefined);
    r = await ui('activityCheck', { hash: h3 });
    assert.deepEqual([r.ok, r.error, r.state], [true, undefined, 'pending']);
    // an hour went by without a receipt: one last look, then "Not confirmed" and no more reads
    chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' ? (reads++, null) : prev ? prev(m) : undefined);
    await L.set({ activity: (await at()).map((t) => (t.hash === h3 ? { ...t, at: Date.now() - 2 * AS.LOOK_FOR } : t)) });
    const before = reads;
    assert.equal((await ui('activityCheck', { hash: h3 })).state, 'unconfirmed');
    assert.equal(reads, before + 1);
    await ui('activityCheck', { hash: h3 });
    assert.equal(reads, before + 1, 'not read again');
    // entries of older versions stay as they were
    await L.set({ activity: [{ hash: TX(30), network: (await ui('state')).network.key, from: me, to, value: '1', at: Date.now(), data: false }] });
    r = await ui('activityCheck', { hash: TX(30) });
    assert.deepEqual([r.state, r.activity[0].status, reads], ['sent', undefined, before + 1]);
  } finally { chain.answer = prev; chain.nonce = null; await L.set({ activity: [] }); await clean(); }
});

test('activity (0.10.20): the list says Pending, Failed and Not confirmed; older entries and confirmed ones read as before', async () => {
  const s = await ui('state');
  const row = (n, extra) => ({ hash: TX(n), network: s.network.key, from: me, to, value: '1000000000000000000', at: Date.now() - 60_000, data: false, ...extra });
  __t.set({ ...s, activity: [row(40, { status: 'pending' }), row(41, { status: 'failed' }), row(42, { status: 'pending', at: Date.now() - 2 * AS.LOOK_FOR }), row(43, { status: 'confirmed' }), row(44, {})] });
  __t.feed({ rows: null, address: me, local: true });
  const html = __t.activityHtml();
  const items = html.split('<a class="item"').slice(1).map((x) => words('<a' + x));
  assert.equal(items.length, 5);
  assert.match(items[0], /^Sent Pending to 0x0000…00AA/);
  assert.match(items[1], /^Sent Failed /);
  assert.match(items[2], /^Sent Not confirmed /);
  assert.match(items[3], /^Sent to /);
  assert.match(items[4], /^Sent to /);
  assert.ok(!/Failed/.test(items[2]), 'not confirmed is never called failed');
  assert.match(html.split('<a class="item"')[2], /class="fi failed"/);
  assert.match(html, /class="tag st bad" title="In a block, but it failed: only the network fee was paid\.">Failed</);
  // the same rows where the explorer is not reachable on OysBio Chain
  __t.feed({ rows: null, address: me });
  assert.match(words(__t.activityHtml()), /Sent Pending .*Sent Failed .*Sent Not confirmed/);
});

test('activity (0.10.20): the popup asks only a few times, passively, and the note after Send says what is known', () => {
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  const pop = fs.readFileSync(new URL('../src/popup.js', import.meta.url), 'utf8');
  assert.match(bg, /const PASSIVE = new Set\(\[[^\]]*'activityCheck'[^\]]*\]\);/, 'reading receipts does not keep the wallet unlocked');
  assert.match(bg, /http\(n\.rpc, \{ timeout: RECEIPT_WAIT, retryCount: 0 \}\) \}\)\.request\(\{ method: 'eth_getTransactionReceipt'/, 'the RPC of its own network, one try');
  assert.match(bg, /await watch\.look\(\)\.catch\(\(\) => \{\}\);\s*\/\/[^\n]*\n\s*await lookActivity\(\)\.catch\(\(\) => \{\}\);/, 'the alarm of the minute, no new timer');
  assert.match(pop, /let actLooks = 12;/);
  assert.match(pop, /setTimeout\(res, 5000\)/);
  assert.doesNotMatch(pop, /text: `Sent\. Transaction \$\{short\(r\.hash\)\}`/, 'no longer "Sent." before the network took it');
  assert.match(pop, /text: `Sent to the network\. Transaction \$\{short\(r\.hash\)\} is pending\.`, hash: r\.hash/);
  assert.match(pop, /text: `Confirmed\. Transaction \$\{short\(want\)\}`/);
  assert.match(pop, /The transaction failed on the network: only the network fee was paid\./);
  assert.match(pop, /t\.status !== 'failed' && same\(t\.to, to\)/, 'a failed payment is not "Paid from this wallet"');
});

test('prices (continuous audit 25 Dec 2026): exchange rates not refreshed for an hour are passed on, and values in another currency say so', async () => {
  const real = globalThis.fetch, realNow = Date.now;
  const t0 = realNow();
  Date.now = () => t0 + 120_000; // past the cache of a minute left by the tests above
  globalThis.fetch = async (u, o) => (String(u).includes('/prices')
    ? new Response(JSON.stringify({ source: 'market', stale: false, fiatStale: true, fiatUpdatedAt: 1, updatedAt: 1, fiat: { usd: 1, eur: 0.9 }, assets: { eth: { usd: 3000 } } }), { status: 200, headers: { 'content-type': 'application/json' } })
    : real(u, o));
  let p;
  try { p = await ui('prices'); } finally { globalThis.fetch = real; Date.now = realNow; }
  assert.deepEqual([p.stale, p.fiatStale], [false, true]);
  const s = await ui('state');
  __t.px(p);
  __t.set({ ...s, fiat: 'eur' });
  assert.equal(words(__t.pxNote()), 'Prices: market, exchange rates may be out of date');
  __t.set({ ...s, fiat: 'usd' });
  assert.equal(words(__t.pxNote()), 'Prices: market', 'values in dollars use no rate');
  __t.px({ ...p, fiatStale: false });
  __t.set({ ...s, fiat: 'eur' });
  assert.equal(words(__t.pxNote()), 'Prices: market');
  __t.px(null);
});

// ---- whole bytes, and an answer that was lost (0.10.27) ----
test('call data and bytes values are whole bytes: an odd number of hex digits is refused before anything is shown', async () => {
  await clean();
  const ok = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [BAD, maxUint256] });
  const odd = '0x' + ok.slice(3);
  for (const tx of [{ data: odd }, { input: odd }, { data: odd, input: odd }, { data: '0x0' }]) assert.match((await page('odd', 'eth_sendTransaction', [{ from: me, to: DAI, ...tx }])).error.message, /odd number of hex digits/);
  assert.equal((await pend()).length, 0);
  // numbers are no bytes: an odd count is normal there
  assert.ok((await page('num', 'eth_sendTransaction', [{ from: me, to: DAI, data: ok, value: '0x1', gas: '0x186a0' }])).pending);
  await clean();
  const types = { EIP712Domain: [{ name: 'chainId', type: 'uint256' }], In: [{ name: 'b', type: 'bytes' }], T: [{ name: 'a', type: 'bytes' }, { name: 'f', type: 'bytes4' }, { name: 'l', type: 'bytes[2][]' }, { name: 'i', type: 'In[]' }] };
  const good = { a: ok, f: '0x095ea7b3', l: [['0x', '0x01']], i: [{ b: '0x02' }] };
  const T = (m) => ({ types, primaryType: 'T', domain: { chainId: 69797 }, message: { ...good, ...m } });
  assert.ok((await page('t0', 'eth_signTypedData_v4', [me, JSON.stringify(T({}))])).pending);
  await clean();
  for (const m of [{ a: odd }, { a: '0X' + ok.slice(2) }, { a: '0xzz' }, { f: '0x95ea7b3' }, { l: [['0x', '0x1']] }, { i: [{ b: '0x02' }, { b: '0x123' }] }]) {
    assert.match((await page('t1', 'eth_signTypedData_v4', [me, JSON.stringify(T(m))])).error.message, /not whole bytes/, JSON.stringify(m).slice(0, 60));
  }
  const { EIP712Domain, ...bare } = types;
  assert.match((await page('t2', 'eth_signTypedData_v4', [me, JSON.stringify({ ...T({}), types: bare, domain: { chainId: 69797, salt: '0x' + '1'.repeat(63) } })])).error.message, /not whole bytes/, 'the salt of a domain that is not described');
  assert.equal((await pend()).length, 0);
});

// the node takes the transaction (or not), and what it says to the wallet: said(raw) for the send, has: what a look at the hash gives
const lossy = (said, has) => {
  const asked = [];
  chain.answer = async (m) => {
    if (m.method === 'eth_sendRawTransaction') { chain.sent.push(m.params[0]); asked.push('send'); return said; }
    if (m.method === 'eth_getTransactionByHash') { asked.push('look'); return has === 'yes' ? { hash: m.params[0], blockNumber: null } : has === 'no' ? null : { drop: true }; }
    return undefined;
  };
  return asked;
};
const activityNow = async () => (await L.get('activity')).activity || [];
const sendFive = async () => {
  const args = { from: me, network: 'mainnet', to, amount: '5' };
  const q = await ui('quote', args);
  return ui('send', { ...args, maxFee: q.maxFee });
};
const LOST = { drop: true }, err = (message, code = -32000) => ({ error: { code, message } });

test('a send whose answer was lost: the node has it, so it is sent like any other, once', async () => {
  try {
    for (const [said, has, looks] of [[LOST, 'yes', 1], [err('upstream timed out'), 'yes', 1], [err('Internal error', -32603), 'yes', 1], [err('nonce too low'), 'yes', 1], [err('already known'), 'no', 0]]) {
      await clean(); await L.set({ activity: [] });
      const asked = lossy(said, has);
      const r = await sendFive();
      assert.equal(r.error, undefined, JSON.stringify(said));
      assert.equal(r.hash, keccak256(chain.sent[0]));
      assert.deepEqual(asked, ['send', ...Array(looks).fill('look')], 'sent once');
      const [e, ...more] = await activityNow();
      assert.deepEqual([e.hash, e.status, e.unsure, more.length], [r.hash, 'pending', undefined, 0]);
    }
  } finally { chain.answer = null; }
});

test('a send whose answer was lost and nobody can tell: in Activity as pending, never "nothing was sent"', async () => {
  try {
    for (const [said, has] of [[LOST, 'no'], [LOST, 'silent'], [err('nonce too low'), 'silent']]) {
      await clean(); await L.set({ activity: [] });
      const asked = lossy(said, has);
      const r = await sendFive(), hash = keccak256(chain.sent[0]);
      assert.match(r.error, /may have been sent \(0x[0-9a-f]{8}…\).*in Activity as pending.*could be paid twice/);
      assert.doesNotMatch(r.error, /nothing was sent|not sent|failed/i);
      assert.deepEqual(r.unsure, { hash, network: 'mainnet' });
      assert.equal(asked.filter((x) => x === 'send').length, 1, 'nothing is sent again by itself');
      const list = await activityNow();
      assert.deepEqual(list.map((e) => [e.hash, e.status, e.unsure, e.value]), [[hash, 'pending', true, '5000000000000000000']]);
    }
  } finally { chain.answer = null; }
});

test('a clear refusal of the node stays an error, and nothing is written to Activity', async () => {
  try {
    for (const [said, has] of [[err('insufficient funds for gas * price + value'), 'no'], [err('insufficient funds for gas * price + value'), 'silent'], [err('replacement transaction underpriced'), 'no'], [err('nonce too low'), 'no'], [err('some rule of this chain'), 'no']]) {
      await clean(); await L.set({ activity: [] });
      lossy(said, has);
      const r = await sendFive();
      assert.ok(r.error);
      assert.doesNotMatch(r.error, /may have been sent/);
      assert.deepEqual([r.unsure, r.hash, (await activityNow()).length], [undefined, undefined, 0]);
    }
  } finally { chain.answer = null; }
});

test('what the error of a broadcast says: known, stale, refused or lost', () => {
  const rpc = (details, code = -32000) => ({ name: 'InvalidInputRpcError', cause: { name: 'RpcRequestError', code, details } });
  const web = (status, details = '') => ({ name: 'HttpRequestError', status, details });
  for (const [e, want] of [[rpc('already known'), 'known'], [rpc('AlreadyKnown'), 'known'], [rpc('unknown transaction type'), 'refused'], [rpc('nonce too low: next nonce 5, tx nonce 4'), 'stale'],
    [rpc('intrinsic gas too low'), 'refused'], [rpc('max fee per gas less than block base fee', -32603), 'refused'], [rpc('context deadline exceeded'), 'lost'], [rpc('request timed out'), 'lost'], [rpc('', -32000), 'lost'],
    [rpc('Internal error', -32603), 'lost'], [web(502), 'lost'], [web(503, 'insufficient funds'), 'refused'], [web(408), 'lost'], [web(429), 'refused'], [web(undefined, 'fetch failed'), 'lost'], [{ name: 'TimeoutError' }, 'lost'], [new Error('x'), 'lost'], [null, 'lost']]) {
    assert.equal(AS.sendErrorKind(e), want, JSON.stringify(e));
  }
});

test('a site whose transaction may have been sent gets its hash, the user is told, and a permission is written down', async () => {
  await clean(); await L.set({ activity: [], approvals: {} });
  const data = encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [BAD, maxUint256] });
  try {
    lossy(LOST, 'no');
    await page('lost1', 'eth_sendTransaction', [{ from: me, to: DAI, data }]);
    const r = await ui('resolve', { id: await first(), approve: true });
    const hash = keccak256(chain.sent[0]);
    assert.deepEqual(answers('lost1').map((a) => [a.result, a.error]), [[hash, undefined]], 'one answer: the hash');
    assert.match(r.error, /may have been sent/);
    assert.equal(r.unsure.hash, hash);
    assert.equal((await activityNow())[0].hash, hash);
    assert.match(JSON.stringify((await L.get('approvals')).approvals).toLowerCase(), new RegExp(BAD.toLowerCase()));
    assert.equal((await pend()).length, 0, 'the request is done: it cannot be confirmed a second time');
    await clean();
    lossy(err('insufficient funds for gas * price + value'), 'no');
    await page('lost2', 'eth_sendTransaction', [{ from: me, to: DAI, data }]);
    await ui('resolve', { id: await first(), approve: true });
    const [a] = answers('lost2');
    assert.ok(a.error && !a.result, 'a refusal is an error for the site');
  } finally { chain.answer = null; await L.set({ approvals: {} }); }
});

test('the screen after a lost answer: what is known, no button that sends, and an approval window that stays open', async () => {
  await clean(); await L.set({ activity: [] });
  const real = globalThis.close; let closed = 0; globalThis.close = () => { closed++; };
  try {
    lossy(LOST, 'no');
    await pay('scr');
    const id = await first();
    const e = await __t.call('resolve', { id, approve: true }).then(() => null, (x) => x);
    assert.ok(e && e.unsure, 'the popup knows it from a plain error');
    await sleep(100); closed = 0; // in the popup nothing is drawn while a press is being carried out
    await __t.fail(e);
    assert.equal(__t.look().name, 'unsure');
    assert.equal(closed, 0, 'the window waits until it was read');
    __t.set(await ui('state'));
    const h = __t.unsure(__t.look().unsure);
    assert.match(words(h), /This may have been sent .*could be paid twice.* Transaction 0x[0-9a-f]{4}…[0-9a-f]{4} Close$/);
    assert.deepEqual(h.match(/data-act="[^"]+"/g).filter((x) => !/"(lock|back|panel|theme)"/.test(x)), ['data-act="unsure-done"']);
    // the list of OysBio Chain is the explorer's: what it does not have yet stands above it
    __t.feed({ rows: [] });
    assert.match(words(__t.activityHtml()), /Sent Pending to 0x0000…00AA/i);
    const [t] = await activityNow();
    __t.feed({ rows: [{ hash: t.hash, from: me, to, value: '0', ok: true, at: Date.now(), kind: 'tx' }] });
    assert.doesNotMatch(words(__t.activityHtml()), /Pending/, 'once the explorer has it, it stands there once');
  } finally { chain.answer = null; globalThis.close = real; await L.set({ activity: [] }); }
});

test('swap and bridge: a lost answer is followed, not called a failure', () => {
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  assert.equal(bg.match(/method: 'eth_sendRawTransaction'/g).length, 1, 'one place hands transactions to the network');
  assert.doesNotMatch(bg, /\.sendRawTransaction\(/);
  const swap = bg.slice(bg.indexOf('  async swap(args) {'), bg.indexOf('// ---- the quantum vault (0.7.3) ----'));
  assert.match(swap, /waitForTransactionReceipt\(\{ hash, timeout: 120000 \}\)\.catch\(\(\) => \{ throw new SentUnsure\(/);
  const bridge = bg.slice(bg.indexOf('  async bridgeConfirm('), bg.indexOf('  async bridgeJobs('));
  assert.ok(bridge.indexOf('bridgeJobs: [job') < bridge.indexOf('throw sent.unsure'), 'the job is kept before the user is told');
});
