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
  assert.deepEqual(chatCall(69797, encodeFunctionData({ abi: ABI, functionName: 'setKey', args: [key] })), { kind: 'key', to: null, public: false, value: 0n, key });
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
    if (u.origin === 'https://rpc.oys.bio') return ok({ jsonrpc: '2.0', id: 1, result: '0x4c4b40' }); // the head of the wallet's own node (OYS-782)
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
  assert.ok(asked.every((u) => u.startsWith('https://explorer.oys.bio/api/') || u === 'https://rpc.oys.bio/'), asked.join(' '));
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
  assert.match(popup, /location\.assign\(`app\.html\?view=\$\{v\}&net=\$\{n\}&in=\$\{inPanel \? 'panel' : 'popup'\}\$\{who\}`\)/);
  // the side panel holds the whole wallet (0.10.4): the panel button, and the panel page is the popup itself
  assert.match(popup, /data-act=\"to-side\"/);
  assert.match(popup, /chrome\.sidePanel\.setOptions\(\{ path: 'popup\.html\?in=panel'/);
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

// ---- internal review of 21 December 2026 (0.10.2) ----
test('an open Chat or Private page does not keep the wallet unlocked, and the chat sends from the account it showed', () => {
  const bg = read(SRC, 'background.js');
  assert.match(bg, /const PASSIVE = new Set\(\['inboxRead', 'inboxList', 'pvRead', 'peek', 'closing', 'preview', 'activityCheck'\]\);/); // WL1 (22 Dec evening): the page's own looks do not keep the wallet open
  assert.match(bg, /function boxTurn\(fn\)/); // WL2: one write of the box at a time
  assert.match(bg, /function saveVault\(vault\) \{\s*return boxTurn\(/);
  // G1: unlock opens the box and sets the session key in the same turn
  assert.match(bg, /async unlock\(\{ password \}\) \{[\s\S]{0,400}?await boxTurn\(async \(\) => \{\s+l = await local\(\);[\s\S]{0,160}?openBox\([\s\S]{0,80}?await S\.set\(\{ vault: data, keyRaw/);
  // G2: a site's transaction keeps the account it was asked for
  assert.match(bg, /\{ tx: keptTx\(params\[0\]\), network: n\.key, what, who: txWho \}/);
  assert.match(bg, /p\.kind === 'private' \|\| p\.kind === 'tx'\) && p\.payload\.who && p\.payload\.who !== address\.toLowerCase\(\)/);
  // G4: the wallet never counts the validators
  for (const file of ['popup.js', 'background.js', 'core/private-tx.js']) assert.doesNotMatch(read(SRC, ...file.split('/')).split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ [^'"`]*$/, '')).join('\n'), /['"`][^'"`\n]*?(?:\b(?:two|2|three|3) validators|of 3 (?:signed|validators)|Two validators|Fewer than two)/, file); // texts, not comments
  assert.match(bg, /lockIfIdle\(\)\s+\.then\(\(\) => \(PASSIVE\.has\(msg\.action\) \? null : touch\(\)\)\)/);
  // what the page asks by itself, every 30 s: only passive actions
  const pageVue = read(SRC, 'private', 'Page.vue');
  assert.deepEqual([...pageVue.matchAll(/ui\('([a-zA-Z]+)'/g)].map((m) => m[1]), ['inboxRead']);
  // a chat key published from an account is its own; quote and send check it
  for (const a of ['ctQuote', 'ctSend']) assert.match(bg, new RegExp(`async ${a}\\(args\\) \\{\\s+const \\{[^}]*\\} = await ctAccount\\(args\\), c = chatCall\\([^)]*\\);\\s+await ownChatKey\\(account, address, c\\);`), a);
  assert.match(bg, /keysFrom\(await account\.signMessage\(\{ message: chatKeyText\(address\) \}\), address\)/);
  const w = read(SRC, 'private', 'wallet.js'), chatTx = w.slice(w.indexOf('async function chatTransaction'), w.indexOf('async function vaultPayment'));
  assert.doesNotMatch(chatTx, /\.\.\.at\(\)/); // never the account of the moment
  assert.equal([...chatTx.matchAll(/\{ network: NET\.key, owner, data/g)].length, 2);
  // the page sends to the chat contract or the vault of its network, nothing else
  assert.match(w, /if \(to === NET\.chat\) return chatTransaction\(tx\);\s+if \(VAULT && to === VAULT\) return vaultPayment\(tx\);\s+return Promise\.reject\(/);
});

test('the wallet checks the receiver\'s chat key on the chain before it locks a message', () => {
  const client = read(SRC, 'private', 'app', 'lib', 'chat-client.js');
  const appFile = path.join(SRC, '..', '..', 'explorer', 'web', 'src', 'lib', 'chat-client.js');
  if (fs.existsSync(appFile)) assert.equal(client.replace(/\r\n/g, '\n'), read(appFile).replace(/\r\n/g, '\n'), 'the copy is the app\'s'); // not in the wallet's own repository
  assert.equal([...client.matchAll(/await lockKeyOf\(/g)].length, 4); // sendMessage, sendSealed, deliverWaiting, group invites
  assert.doesNotMatch(client.slice(client.indexOf('export async function sendMessage')), /keyOf\((to|m\.to), \{ fresh: true \}\)/);
  const lock = client.slice(client.indexOf('export async function lockKeyOf'), client.indexOf('export async function lockKeyOf') + 900);
  assert.match(lock, /functionName: 'keyHash'/);
  assert.match(lock, /cc\.bundleHash\(k\.key\)/);
  assert.match(read(SRC, 'private', 'Page.vue'), /\npinContract\(NET\.chat\);/);
});

test('alerts of the computer name neither the writer nor the amount of what is private, and several make one', async () => {
  const { alertOfMany } = await import('../src/core/inbox.js');
  const from = person().low;
  for (const kind of ['private', 'transfer', 'waiting']) {
    const a = JSON.stringify(alertOf({ kind, chainId: 69797, from, amount: '12.5' }));
    assert.ok(!a.includes(from.slice(2, 6)) && !a.includes(from.slice(-4)) && !a.includes('12.5'), a);
  }
  assert.match(alertOf({ kind: 'public', chainId: 69797, from }).title, /^Public message from 0x/);
  assert.deepEqual(alertOfMany([1, 2, 3]), { title: '3 new in OysBio Wallet', message: 'Messages or private transfers. Open the wallet to see them.' });
});

test('one look at a time; the relay\'s list is read back to what was seen; my own messages are never announced', async () => {
  const { makeWatch } = await import('../src/watch.js');
  const { sealWithKey, openWithKey } = await import('../src/core/vault.js');
  const me = person(), friend = person();
  const [myKeys, friendKeys] = await Promise.all([keysOf(me), keysOf(friend)]);
  const keyRaw = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const pages = [[], []]; // newest page first; the second page is older
  const asked = [];
  let keyDown = false, slow = null;
  globalThis.fetch = async (url) => {
    const u = new URL(url), p = u.pathname.replace(/^\/api/, '');
    asked.push(p + u.search);
    if (slow) await slow;
    const ok = (j) => ({ ok: true, status: 200, json: async () => j });
    if (p === '/chat/messages') return ok({ messages: [] });
    if (p === '/chat/sealed') {
      const older = u.searchParams.get('before');
      const page = older ? pages[1] : pages[0];
      return ok({ messages: page.slice().reverse(), next: older ? 0 : (pages[1].length ? Math.max(...pages[1].map((m) => m.block)) : 0) });
    }
    if (p === '/chat/key') {
      const a = u.searchParams.get('addr');
      if (keyDown && u.searchParams.get('all')) return { ok: false, status: 503, json: async () => ({}) };
      const k = a === me.low ? myKeys : a === friend.low ? friendKeys : null;
      return ok(k ? { valid: true, key: k.bundleHex, keys: [{ key: k.bundleHex, block: 1 }] } : { valid: false, key: null, keys: [] });
    }
    if (p.startsWith('/shielded/waiting/')) return ok({ amount: '0' });
    if (p === '/shielded/info') return ok({ open: false });
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const L = fakeStore(), S = fakeStore(), alerts = [];
  const w = makeWatch({ L, S, sealWithKey, openWithKey, local: async () => ({ box: { x: 1 }, network: 'mainnet' }),
    current: async () => ({ s: { keyRaw }, account: me.account, address: me.account.address }), notify: (id, a) => alerts.push([id, a]) });
  await w.set({ desktop: true });
  let block = 1000;
  const add = (page, text, from = friend, to = me) => pages[page].push({ block: ++block, tx: `0x${block.toString(16).padStart(64, '0')}`, log: 0, value: '0',
    data: toHex(cc.seal({ me: from === me ? myKeys : friendKeys, from: from.low, to: to.low, toBundle: (to === me ? myKeys : friendKeys).bundleHex, text, chain: 69797 })) });
  add(0, 'seen before');
  await w.look(); // the first look sets the marks
  // two alarms at once: one look
  let go;
  slow = new Promise((r) => { go = r; });
  const n = asked.length, a = w.look(), b = w.look();
  assert.equal(a, b);
  go(); slow = null;
  await Promise.all([a, b]);
  assert.equal(asked.filter((x, i) => i >= n && x.startsWith('/chat/messages')).length, 1);
  // a busy relay: two pages came in since the last look; both are read, newest first
  add(1, 'older new one');
  add(0, 'newer new one');
  pages[0].sort((x, y) => x.block - y.block);
  // my own message through the relay, while the explorer cannot tell the writer's keys: not announced
  keyDown = true;
  add(0, 'mine', me, friend);
  await w.look();
  const got = await w.list();
  assert.deepEqual(got.map((i) => [i.kind, i.from]), [['private', null], ['private', null]]); // the writer's key could not be read: no name
  assert.equal(got.length, 2, 'the two from my friend, not mine');
  assert.ok(asked.some((x) => /^\/chat\/sealed\?before=\d+$/.test(x)), 'the older page was read');
  // one alert for both, naming nobody
  assert.equal(alerts.length, 1);
  assert.match(alerts[0][0], /^69797:chat:many-\d+$/);
  // the same again: nothing new, no alert
  await w.look();
  assert.equal(alerts.length, 1);
});

test('WP3: the notification list and its marks are per account, and a waiting entry names its account', async () => {
  const { waitingFind, forAccount, markRead } = await import('../src/core/inbox.js');
  const A = '0x' + 'a1'.repeat(20), B = '0x' + 'b2'.repeat(20);
  const fa = waitingFind('5', { me: A, chainId: 69797, mark: '0', format: String }), fb = waitingFind('5', { me: B, chainId: 69797, mark: '0', format: String });
  assert.notEqual(fa.items[0].id, fb.items[0].id);
  const list = [{ ...fa.items[0], read: false }, { ...fb.items[0], read: false }];
  assert.deepEqual(forAccount(list, A.toUpperCase()).map((i) => i.account), [A]);
  const after = markRead(list, { chainId: 69797, view: 'private', account: A });
  assert.deepEqual(after.map((i) => i.read), [true, false]);
});

// ---- OYS-782 (marker clamped to the node's head) and OYS-820 (ids with a per-device salt) ----
test('a block far beyond the head of the wallet\'s node neither silences later messages nor sets the marker', async () => {
  const { chatFinds, HEAD_MARGIN } = await import('../src/core/inbox.js');
  const me = '0x' + 'a1'.repeat(20), open = () => ({ from: '0x' + 'b2'.repeat(20), public: true, text: 'x' });
  const msg = (block, tx) => ({ block, tx, log: 0, to: me, value: '0', data: '0x' });
  const evil = [msg(9e15, '0xevil'), msg(1005, '0x1')];
  const r = chatFinds(evil, { me, chainId: 69797, mark: 1000, open, head: 1010 });
  assert.equal(r.seen, 1005);
  assert.equal(r.items.length, 1);
  const next = chatFinds([msg(1011, '0x2')], { me, chainId: 69797, mark: r.seen, open, head: 1012 });
  assert.equal(next.items.length, 1, 'the next real message is still announced');
  // a marker kept too far ahead earlier comes back to the head
  assert.equal(chatFinds([], { me, chainId: 69797, mark: 9e15, open, head: 1010 }).seen, 1010 + HEAD_MARGIN);
  // no head known: as before
  assert.equal(chatFinds([msg(5000, '0x3')], { me, chainId: 69797, mark: 1000, open }).seen, 5000);
});

test('alert ids are an HMAC under a per-device salt: no amount, place or transaction hash, stable per device', async () => {
  const { chatFinds, transferFinds, waitingFind, alertId, newSalt } = await import('../src/core/inbox.js');
  const me = '0x' + 'a1'.repeat(20), salt = newSalt(), other = newSalt();
  assert.match(salt, /^[0-9a-f]{64}$/); assert.notEqual(salt, other);
  const tx = '0x' + 'ab'.repeat(32);
  const c = chatFinds([{ block: 11, tx, log: 0, to: me, value: '0', data: '0x' }], { me, chainId: 69797, mark: 10, salt, open: () => ({ from: '0x' + 'b2'.repeat(20), public: true, text: 'x' }) });
  assert.ok(!c.items[0].id.includes(tx.slice(2, 14)), c.items[0].id);
  assert.match(c.items[0].id, /^69797:chat:[0-9a-f]{32}$/);
  const t = transferFinds([{ kind: 'received', pos: 7, v: 123456n, time: 1 }], { me, chainId: 69797, mark: 3, salt, format: (v) => String(v) });
  assert.equal(t.items[0].id, `69797:transfer:${alertId(salt, '69797|transfer|7')}`);
  assert.notEqual(t.items[0].id, '69797:transfer:7');
  const w = waitingFind('5000000000000000000', { me, chainId: 69797, mark: '0', salt, format: (v) => String(v) });
  assert.ok(!w.items[0].id.includes('5000000') && !w.items[0].id.includes(me.slice(2, 10)), w.items[0].id);
  // same device, same event: same id (never announced twice); another device: another id
  const again = transferFinds([{ kind: 'received', pos: 7, v: 1n, time: 1 }], { me, chainId: 69797, mark: 3, salt, format: String });
  assert.equal(again.items[0].id, t.items[0].id);
  assert.notEqual(transferFinds([{ kind: 'received', pos: 7, v: 1n, time: 1 }], { me, chainId: 69797, mark: 3, salt: other, format: String }).items[0].id, t.items[0].id);
});
