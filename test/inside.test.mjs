// Private and Chat inside the wallet's window, and what came in (0.10.0): the guard of the chat, the rules of the list, and a look of the
// background against a stand-in explorer, with messages locked by the app's own code. No network.
//   node --test test/inside.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeFunctionData, parseAbi, stringToHex, toHex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CHAT, CHAT_ORIGINS, KEY_BYTES, chatKeyText, chatTextRequest, chatCall } from '../src/core/chat-guard.js';
import { chatFinds, transferFinds, waitingFind, addItems, badgeText, markRead, alertOf, wordsOf, markOf, preview, MOST_ITEMS } from '../src/core/inbox.js';
import * as cc from '../src/private/app/lib/chat-crypto.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(HERE, '..', 'src');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const ABI = parseAbi(['function setKey(bytes)', 'function send(address,bytes) payable', 'function transfer(address,uint256)']);
const person = () => { const a = privateKeyToAccount(generatePrivateKey()); return { account: a, low: a.address.toLowerCase() }; };
const keysOf = async (p) => cc.keysFrom(await p.account.signMessage({ message: cc.keyText(p.low) }));

test('the chat key text is the app\'s word for word, and the contracts are the registered ones', () => {
  for (let i = 0; i < 5; i++) { const p = person(); assert.equal(chatKeyText(p.account.address), cc.keyText(p.low)); }
  const registry = (net) => JSON.parse(read(SRC, '..', '..', 'chain', net, 'contracts.json'));
  for (const [net, id] of [['mainnet', 69797], ['testnet', 69798]]) {
    const file = path.join(SRC, '..', '..', 'chain', net, 'contracts.json');
    if (!fs.existsSync(file)) continue; // the wallet's own repository has no registry
    const all = JSON.stringify(registry(net)).toLowerCase();
    assert.ok(all.includes(CHAT[id]), `${net}: ${CHAT[id]}`);
  }
  assert.equal(KEY_BYTES, cc.KEY_BYTES);
  assert.deepEqual(CHAT_ORIGINS, ['https://app.oys.bio', 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio']);
  // the page's network file names the same contracts
  const net = read(SRC, 'private', 'net.js');
  for (const a of Object.values(CHAT)) assert.ok(net.includes(`chat: '${a}'`), a);
});

test('sites: the chat key text is signed for app.oys.bio and the explorers only, word for word', () => {
  const p = person(), text = cc.keyText(p.low), hex = stringToHex(text);
  for (const o of CHAT_ORIGINS) assert.deepEqual(chatTextRequest(hex, o), { owner: p.low });
  for (const o of ['https://evil.example', 'https://app.oys.bio.evil.example', 'http://app.oys.bio', 'https://dex.oys.bio', 'null']) assert.match(chatTextRequest(hex, o).refuse, /Only app\.oys\.bio and explorer\.oys\.bio/, o);
  // changed a little, or written with letters of other scripts: refused everywhere
  assert.ok(chatTextRequest(stringToHex(text.replace('Version: 1', 'Version: 2')), 'https://app.oys.bio').refuse);
  assert.ok(chatTextRequest(stringToHex(text.replace('OysBio Chat key', 'Оуsвio Chat kеу')), 'https://evil.example').refuse);
  assert.ok(chatTextRequest(stringToHex('Please sign: oysbio  chat-key'), 'https://evil.example').refuse);
  assert.equal(chatTextRequest(stringToHex('Sign in to example.com'), 'https://evil.example'), null);
  assert.equal(chatTextRequest('0xzz', 'https://evil.example'), null);
});

test('the chat page may send two calls of the chat contract, and nothing else', () => {
  const key = toHex(new Uint8Array(KEY_BYTES).fill(7).map((x, i) => (i === 0 ? 1 : x)));
  const to = person().low;
  assert.deepEqual(chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'setKey', args: [key] })), { kind: 'key', to: null, public: false, value: 0n });
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'setKey', args: [key] }), '1'), /sends no coins/);
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'setKey', args: [key.slice(0, -2)] })), /not a chat key/);
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'setKey', args: ['0x02' + key.slice(4)] })), /not a chat key/);
  const pub = cc.publicMessage({ text: 'hello' });
  assert.deepEqual(chatCall(69798, encodeFunctionData({ abi: ABI, functionName: 'send', args: [to, toHex(pub)] }), '5'), { kind: 'message', to, public: true, value: 5n });
  assert.equal(chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'send', args: [to, toHex(new Uint8Array(cc.ENVELOPE).fill(3))] })).public, false);
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'transfer', args: [to, 1n] })), /not a message/);
  assert.throws(() => chatCall(1, encodeFunctionData({ abi: ABI, functionName: 'send', args: [to, '0x01'] })), /OysBio Chain and its Testnet only/);
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'send', args: [to, toHex(new Uint8Array(9000))] })), /not a message/);
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'send', args: [to, '0x'] })), /not a message/);
  assert.throws(() => chatCall(69797, '0x12'), /not a message/);
  assert.throws(() => chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'send', args: [to, '0x01'] }), '-1'), /amount/);
});

test('the list: a first look announces nothing, later only what is new, for me, not by me', () => {
  const me = person().low, other = person().low;
  const raw = (block, from, data, extra = {}) => ({ block, from, to: me, data, tx: `0x${String(block).padStart(64, '0')}`, log: 0, value: '0', ...extra });
  const open = (m) => { const p = cc.readPublic(m.data); return { from: m.from, public: !!p, text: p ? p.m : '' }; };
  const pub = (t) => toHex(cc.publicMessage({ text: t }));
  const first = chatFinds([raw(10, other, pub('old'))], { me, chainId: 69797, mark: null, open });
  assert.deepEqual(first, { items: [], seen: 10 });
  const later = chatFinds([raw(12, other, pub('hi\u202ethere')), raw(11, me, pub('mine')), raw(10, other, pub('old')), raw(13, other, '0x0102', { to: other })], { me, chainId: 69797, mark: 10, open });
  assert.equal(later.seen, 13);
  assert.equal(later.items.length, 1);
  assert.equal(later.items[0].kind, 'public'); assert.equal(later.items[0].from, other); assert.equal(later.items[0].preview, 'hi there');
  const locked = chatFinds([raw(14, other, toHex(new Uint8Array(40)))], { me, chainId: 69797, mark: 13, open });
  assert.equal(locked.items[0].kind, 'private'); assert.equal(locked.items[0].preview, '');
  // private transfers and what waits
  const h = [{ kind: 'received', pos: 3, v: 5n, from: other, time: 1 }, { kind: 'sent', pos: 4, v: 1n }, { kind: 'received', pos: 7, v: 2n, from: null, time: 2 }];
  assert.deepEqual(transferFinds(h, { me, chainId: 69798, mark: null, format: String }), { items: [], seen: 7 });
  const t = transferFinds(h, { me, chainId: 69798, mark: 3, format: String });
  assert.deepEqual(t.items.map((i) => [i.kind, i.amount, i.from]), [['transfer', '2', null]]);
  assert.deepEqual(waitingFind('5', { me, chainId: 69797, mark: null, format: String }), { items: [], seen: '5' });
  assert.equal(waitingFind('5', { me, chainId: 69797, mark: '5', format: String }).items.length, 0);
  assert.equal(waitingFind('9', { me, chainId: 69797, mark: '5', format: String }).items[0].amount, '4');
  // one entry per id, newest first, at most MOST_ITEMS; counted until read on its screen
  let list = addItems([], later.items);
  list = addItems(list, later.items);
  assert.equal(list.length, 1);
  list = addItems(list, [...locked.items, ...t.items]);
  assert.equal(badgeText(list), '3');
  assert.equal(badgeText(markRead(list, { chainId: 69797, view: 'chat' })), '1');
  assert.equal(badgeText(markRead(list, { chainId: 69798, view: 'private' })), '2');
  assert.equal(badgeText(markRead(list, { view: 'all' })), '');
  const many = addItems([], Array.from({ length: 80 }, (_, i) => ({ id: `x${i}`, kind: 'public', chainId: 69797 })));
  assert.equal(many.length, MOST_ITEMS); assert.equal(badgeText(addItems(many, Array.from({ length: 80 }, (_, i) => ({ id: `y${i}`, kind: 'public' })))), '50');
  assert.equal(badgeText(Array.from({ length: 120 }, () => ({ read: false }))), '99+');
  // an alert of the computer never holds the text of a message
  for (const i of list) { const a = alertOf(i); assert.ok(!JSON.stringify(a).includes('hi there'), JSON.stringify(a)); assert.ok(wordsOf(i).title); }
  assert.notEqual(markOf(69797, me), markOf(69798, me)); assert.ok(!markOf(69797, me).includes(me.slice(2, 10)));
  assert.equal(preview('x'.repeat(200)).length, 91);
});

// ---- the background's look, against a stand-in explorer ----
function fakeStore() {
  const m = new Map();
  return { m, async get(k) { if (k === null) return Object.fromEntries(m); const ks = Array.isArray(k) ? k : [k]; return Object.fromEntries(ks.filter((x) => m.has(x)).map((x) => [x, structuredClone(m.get(x))])); },
    async set(o) { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)); }, async remove(k) { for (const x of [].concat(k)) m.delete(x); } };
}
test('the background finds public, locked and relayed messages for the account, and never the account\'s own', async () => {
  const { makeWatch } = await import('../src/watch.js');
  const { sealWithKey, openWithKey } = await import('../src/core/vault.js');
  const me = person(), friend = person(), stranger = person();
  const [myKeys, friendKeys, strangerKeys] = await Promise.all([keysOf(me), keysOf(friend), keysOf(stranger)]);
  const keyRaw = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const api = { in: [], sealed: [] };
  const asked = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url), p = u.pathname.replace(/^\/api/, '');
    asked.push(u.origin + u.pathname);
    const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (p === '/chat/messages') return ok({ messages: api.in.slice().reverse() });
    if (p === '/chat/sealed') return ok({ messages: api.sealed.slice().reverse() });
    if (p === '/chat/key') {
      const a = u.searchParams.get('addr'), k = a === me.low ? myKeys : a === friend.low ? friendKeys : null;
      return ok(k ? { valid: true, key: k.bundleHex, keys: [{ key: k.bundleHex, block: 1 }] } : { valid: false, key: null, keys: [] });
    }
    if (p.startsWith('/shielded/waiting/')) return ok({ amount: '0' });
    if (p === '/shielded/info') return ok({ open: false });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const L = fakeStore(), S = fakeStore();
  let unlocked = true;
  const w = makeWatch({ L, S, sealWithKey, openWithKey,
    local: async () => ({ box: { x: 1 }, network: 'mainnet' }),
    current: async () => (unlocked ? { s: { keyRaw }, account: me.account, address: me.account.address } : { s: {}, account: null, address: null }) });
  let block = 100, log = 0;
  const add = (list, o) => list.push({ block: ++block, tx: `0x${(++log).toString(16).padStart(64, '0')}`, log: 0, value: '0', ...o });
  add(api.in, { from: friend.low, to: me.low, data: toHex(cc.publicMessage({ text: 'before the first look' })) });
  await w.look();
  assert.deepEqual(await w.list(), []); // the first look only sets what was seen
  assert.ok(asked.every((u) => u.startsWith('https://explorer.oys.bio/api/')), asked.join(' '));
  add(api.in, { from: friend.low, to: me.low, data: toHex(cc.publicMessage({ text: 'hello there' })) });
  add(api.in, { from: stranger.low, to: me.low, data: toHex(cc.seal({ me: strangerKeys, from: stranger.low, to: me.low, toBundle: myKeys.bundleHex, text: 'locked', chain: 69797 })) });
  add(api.sealed, { data: toHex(cc.seal({ me: friendKeys, from: friend.low, to: me.low, toBundle: myKeys.bundleHex, text: 'relayed', chain: 69797 })) });
  add(api.sealed, { data: toHex(cc.seal({ me: myKeys, from: me.low, to: friend.low, toBundle: friendKeys.bundleHex, text: 'by me', chain: 69797 })) });
  add(api.sealed, { data: toHex(cc.seal({ me: friendKeys, from: friend.low, to: stranger.low, toBundle: strangerKeys.bundleHex, text: 'not mine', chain: 69797 })) });
  // a relayed message that names my friend, locked by somebody else: shown without a sender
  add(api.sealed, { data: toHex(cc.seal({ me: strangerKeys, from: friend.low, to: me.low, toBundle: myKeys.bundleHex, text: 'forged', chain: 69797 })) });
  await w.look();
  const got = await w.list();
  assert.deepEqual(got.map((i) => [i.kind, i.from, i.preview]).sort(), [
    ['private', null, ''], ['private', friend.low, ''], ['private', stranger.low, ''], ['public', friend.low, 'hello there'],
  ].sort());
  await w.look();
  assert.equal((await w.list()).length, 4, 'nothing twice');
  // locked: what the chain addresses to me is still found; relayed messages wait for the keys
  unlocked = false;
  add(api.in, { from: friend.low, to: me.low, data: toHex(cc.publicMessage({ text: 'while locked' })) });
  add(api.sealed, { data: toHex(cc.seal({ me: friendKeys, from: friend.low, to: me.low, toBundle: myKeys.bundleHex, text: 'relayed, locked', chain: 69797 })) });
  await w.look();
  assert.equal((await w.list()).length, 5);
  unlocked = true;
  await w.look();
  assert.equal((await w.list()).length, 6);
  // what is kept on disk names no address and holds no text
  const disk = JSON.stringify(Object.fromEntries(L.m));
  for (const s of [me.low, friend.low, 'hello', 'locked']) assert.ok(!disk.includes(s), s);
  assert.equal(S.m.get('inboxWatch'), me.low); // the account to watch while locked: in memory only
  // read on its screen, cleared, and off
  await w.read({ chainId: 69797, view: 'chat' });
  assert.equal(badgeText(await w.list()), '');
  await w.set({ watch: false });
  assert.deepEqual(await w.list(), []);
  const n = asked.length;
  await w.look();
  assert.equal(asked.length, n, 'off: nothing is asked');
});

test('a new account: the first message relayed to it after it publishes a key is announced, not taken as already seen', async () => {
  const { makeWatch } = await import('../src/watch.js');
  const { sealWithKey, openWithKey } = await import('../src/core/vault.js');
  const me = person(), friend = person();
  const [myKeys, friendKeys] = await Promise.all([keysOf(me), keysOf(friend)]);
  const keyRaw = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const api = { sealed: [], published: false };
  globalThis.fetch = async (url) => {
    const u = new URL(url), p = u.pathname.replace(/^\/api/, '');
    const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (p === '/chat/messages') return ok({ messages: [] });
    if (p === '/chat/sealed') return ok({ messages: api.sealed.slice().reverse() });
    if (p === '/chat/key') {
      const a = u.searchParams.get('addr'), k = a === me.low && api.published ? myKeys : a === friend.low ? friendKeys : null;
      return ok(k ? { valid: true, key: k.bundleHex, keys: [{ key: k.bundleHex, block: 1 }] } : { valid: false, key: null, keys: [] });
    }
    if (p.startsWith('/shielded/waiting/')) return ok({ amount: '0' });
    if (p === '/shielded/info') return ok({ open: false });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const L = fakeStore(), S = fakeStore();
  const w = makeWatch({ L, S, sealWithKey, openWithKey, local: async () => ({ box: { x: 1 }, network: 'testnet' }),
    current: async () => ({ s: { keyRaw }, account: me.account, address: me.account.address }) });
  let block = 500;
  const add = (o) => api.sealed.push({ block: ++block, tx: `0x${block.toString(16).padStart(64, '0')}`, log: 0, value: '0', ...o });
  add({ data: toHex(cc.seal({ me: friendKeys, from: friend.low, to: friend.low, toBundle: friendKeys.bundleHex, text: 'for somebody else', chain: 69798 })) });
  await w.look(); // no key yet
  api.published = true;
  add({ data: toHex(cc.seal({ me: friendKeys, from: friend.low, to: me.low, toBundle: myKeys.bundleHex, text: 'welcome', chain: 69798 })) });
  await w.look(); // the first look with a key: the message came before it
  assert.deepEqual((await w.list()).map((i) => [i.kind, i.from]), [['private', friend.low]]);
});

test('Private and Chat open in the wallet\'s window, and the build carries the page', async () => {
  const popup = read(SRC, 'popup.js');
  assert.match(popup, /if \(act === 'private-page' \|\| act === 'chat-page'\) return inside\(/);
  assert.match(popup, /location\.assign\(`app\.html\?view=\$\{v\}&net=\$\{n\}&in=popup\$\{who\}`\)/);
  assert.match(popup, /who = v === 'chat' && \/\^0x\[0-9a-f\]\{40\}\$\/\.test\(to\)/); // only an address goes into the link
  // 0.10.1: an unlocked wallet opens its own chat page by itself; it presses Open chat only, never Publish (a transaction)
  const pageVue = read(SRC, 'private', 'Page.vue'), once = pageVue.slice(pageVue.indexOf('function openChatOnce'), pageVue.indexOf('onMounted('));
  assert.match(once, /if \(!inWallet \|\| VIEW !== 'chat'\) return;/);
  assert.match(once, /!wallet\.unlocked \|\| !wallet\.account/);
  assert.deepEqual([...once.matchAll(/data-test="([a-z-]+)"/g)].map((m) => m[1]).sort(), ['chat-open', 'chat-to']);
  assert.doesNotMatch(popup, /tabs\.create\(\{ url: chrome\.runtime\.getURL\(`private\.html/); // no tab any more
  assert.match(popup, /if \(first && first\.unlocked && !first\.pending\.length\) inside\(/); // a waiting site request comes first
  const page = read(SRC, 'private', 'Page.vue');
  assert.match(page, /if \(!mayLeave\(\)\) return;/); // an unfinished private transfer asks before Back
  assert.match(page, /chrome\.sidePanel\.open\(\{ windowId \}\)/);
  const net = read(SRC, 'private', 'net.js');
  assert.match(net, /export const appHref = \(p = '\/'\) => \(p === '\/chat' \? pageHref\(\{ view: 'chat' \}\)/); // the chat note points to the wallet's own chat
  const { buildPrivate } = await import('../build-private.mjs');
  const out = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'oys-inside-'));
  try {
    await buildPrivate(out, { bundle: true, minify: true, target: 'chrome116', legalComments: 'none', logLevel: 'silent', define: {} });
    for (const f of ['app.html', 'private.html', 'private.js', 'private.css', 'private-worker.js']) assert.ok(fs.existsSync(path.join(out, f)), f);
    const js = fs.readFileSync(path.join(out, 'private.js'), 'utf8');
    for (const s of ['chat-gate', 'chat-quick', 'sh-vault', 'iw-back', 'iw-side', 'ctText', 'ctQuote', 'ctSend']) assert.ok(js.includes(s), s);
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});
