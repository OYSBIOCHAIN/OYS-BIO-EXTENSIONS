// OysBio Mail in the wallet: the Email tab and the "New email" notification. The mail
// keys, the walk over the chain, what the RPC is asked, what is announced and what is shown, against a stand-in RPC, with
// messages sealed by the site's own code (test/ref/mail-crypto.mjs). No network.
// Made-up people only: their keys come from fixed test words.
//   node --test test/mail-inbox.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeAbiParameters, keccak256, stringToHex, toEventSelector, toFunctionSelector, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import * as mc from '../src/core/mail-crypto.js';
import * as mi from '../src/core/mail-inbox.js';
import { MAIL_ORIGINS, mailTextRequest } from '../src/core/mail-guard.js';
import { KINDS, alertOf, alertOfMany, wordsOf, markRead, badgeText, markOf } from '../src/core/inbox.js';
import * as ref from './ref/mail-crypto.mjs';
import { html, text, isSafeHTML } from '../src/core/safe-html.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(HERE, '..', 'src');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r/g, '');
const SITE = path.join(HERE, '..', '..', 'mail-panel', 'server', 'shared', 'mail-crypto.mjs');
const person = (label) => { const account = privateKeyToAccount(keccak256(stringToHex(`oysbio wallet mail test: ${label}`))); return { label, account, low: account.address.toLowerCase() }; };
const keysOf = async (p) => mc.keysFrom(await p.account.signMessage({ message: mc.mailKeyText(p.low) }), p.low);
const NOW = Math.floor(Date.now() / 1000);

// the top-level declarations of a module, by name (a function, a const, a class: from its first line to the next declaration or comment)
function chunks(src) {
  const START = /^(?:export\s+)?(?:async\s+)?(?:function\s+([A-Za-z_$][\w$]*)|(?:const|let|class)\s+([A-Za-z_$][\w$]*))/;
  const out = new Map();
  let name = null, buf = [];
  const flush = () => {
    if (name) {
      while (buf.length && (!buf[buf.length - 1].trim() || /^\s*(\/\/|\/\*\*|\*)/.test(buf[buf.length - 1]))) buf.pop();
      out.set(name, buf.join('\n'));
    }
    name = null; buf = [];
  };
  for (const l of src.replace(/\r/g, '').split('\n')) {
    const m = START.exec(l);
    if (m) { flush(); name = m[1] || m[2]; buf = [l]; continue; }
    if (/^(import |\/\/|\/\*\*)/.test(l)) { flush(); continue; }
    if (name) buf.push(l);
  }
  flush();
  return out;
}
// the wallet's copy reads with DecompressionStream, so two functions are async: the same body without async and await
const syncOf = (s) => s.replace(/^export\s+/gm, '').replace(/\basync\s+(?=function|\()/g, '').replace(/\bawait\s+/g, '');

// ---- a stand-in chain: Sealed events of the chat contract, each naming the block of the one before ----
function chainOf() {
  const events = [], txs = new Map();
  let last = 0, n = 0;
  return {
    events, txs,
    get top() { return last; },
    // one transaction at `block` (by the mail relay to the chat contract unless `from` or `to` say otherwise), its parts in a row
    post(block, parts, from = mi.MAIL_RELAY, to = mi.MAIL_CHAT) {
      const tx = keccak256(stringToHex(`test tx ${++n}`));
      txs.set(tx, { hash: tx, from, to });
      const base = events.filter((e) => parseInt(e.blockNumber, 16) === block).length;
      parts.forEach((p, i) => {
        events.push({ address: mi.MAIL_CHAT, topics: [mi.SEALED_TOPIC, keccak256(stringToHex(`tag ${n}.${i}`))], data: encodeAbiParameters([{ type: 'bytes' }, { type: 'uint64' }], [p, BigInt(last)]), blockNumber: toHex(block), logIndex: toHex(base + i), transactionHash: tx, removed: false });
        last = block;
      });
      return tx;
    },
  };
}
function mailOf({ from = null, fromMail, fromName = null, to, s, txt = '', h = null, a = [], x, dr, d = NOW }) {
  const c = { v: 1, k: 'mail', ch: 69797, id: ref.randomId(), f: { a: from, m: fromMail, n: fromName }, t: [to], c: [], s, d, txt, h, a };
  if (x) c.x = x;
  if (dr) c.dr = dr;
  return c;
}
const sealedHex = (content, { kind = 1, e, to }) => ref.sealMail({ packed: ref.packContent(content, { kind, e }), to }).map(ref.toHex);
async function keyRecordOf(p, keys, issued) {
  const signature = await p.account.signMessage({ message: ref.createText({ name: p.label, address: p.low, bundleHash: keys.hash, issued }) });
  return ref.toHex(ref.keyRecord({ chainId: 69797, address: p.low, bundle: keys.bundle, issued, name: p.label, signature }));
}
const attachment = (n, sz) => ({ n, ty: 'application/pdf', sz, b: { id: ref.randomId(), k: 'ab'.repeat(32), h: 'cd'.repeat(32), sz: sz + 41 } });

function fakeStore() {
  const m = new Map();
  return {
    m,
    async get(k) { if (k === null) return Object.fromEntries(m); const ks = Array.isArray(k) ? k : [k]; return Object.fromEntries(ks.filter((x) => m.has(x)).map((x) => [x, structuredClone(m.get(x))])); },
    async set(o) { for (const [k, v] of Object.entries(o)) m.set(k, structuredClone(v)); },
    async remove(k) { for (const x of [].concat(k)) m.delete(x); },
    async clear() { m.clear(); },
  };
}
// the name an OysBio Names call asks for
const nameIn = (params) => { const d = params[0].data.slice(10), len = parseInt(d.slice(64, 128), 16); return Buffer.from(d.slice(128, 128 + 2 * len), 'hex').toString(); };
// the RPC of OysBio Chain as mail-watch.js asks it: lastSealed, OysBio Names, the logs, the transactions, the receipts of a block; one
// call or a batch. hooks.call(method, params) sees every call, hooks.batch(methods) every request, hooks.logs() may hold eth_getLogs.
function fakeRpc(chain, holders, hooks = {}) {
  const asked = [];
  const answer = (method, params) => {
    if (method === 'eth_chainId') return '0x110a5';
    if (method === 'eth_call' && params[0].to === mi.MAIL_CHAT && params[0].data === mi.SEL_LAST_SEALED) return '0x' + chain.top.toString(16).padStart(64, '0');
    if (method === 'eth_call' && params[0].to === mi.MAIL_NAMES && params[0].data.startsWith(mi.SEL_ADDRESS_OF)) return '0x' + (holders[nameIn(params)] || '0x' + '00'.repeat(20)).slice(2).padStart(64, '0');
    if (method === 'eth_getLogs') {
      const f = parseInt(params[0].fromBlock, 16), t = parseInt(params[0].toBlock, 16);
      return chain.events.filter((e) => { const b = parseInt(e.blockNumber, 16); return b >= f && b <= t; });
    }
    if (method === 'eth_getTransactionByHash') return chain.txs.get(params[0]) || null;
    if (method === 'eth_getTransactionReceipt') return { logs: chain.events.filter((e) => e.transactionHash === params[0]) };
    if (method === 'eth_getBlockReceipts') {
      const here = chain.events.filter((e) => parseInt(e.blockNumber, 16) === parseInt(params[0], 16));
      return [...new Set(here.map((e) => e.transactionHash))].map((h) => ({ transactionHash: h, blockNumber: params[0], status: '0x1', from: chain.txs.get(h).from, to: chain.txs.get(h).to, logs: here.filter((e) => e.transactionHash === h) }));
    }
    return undefined;
  };
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://rpc.test/');
    assert.equal(init.credentials, 'omit');
    const body = JSON.parse(init.body), many = Array.isArray(body), list = many ? body : [body];
    if (hooks.batch) hooks.batch(list.map((c) => c.method));
    const out = [];
    for (const { method, params, id } of list) {
      asked.push(method);
      if (hooks.call) hooks.call(method, params);
      if (method === 'eth_getLogs' && hooks.logs) await hooks.logs();
      const result = answer(method, params);
      if (result === undefined) return { ok: false, status: 400, json: async () => ({}) };
      out.push({ jsonrpc: '2.0', id, result });
    }
    // a batch is answered in another order: the wallet matches the answers by their id
    return { ok: true, status: 200, json: async () => (many ? out.reverse() : out[0]) };
  };
  return asked;
}
// the watcher of one account with its Email tab opened, over the stand-in RPC; `from` (an earlier watcher) gives the same storage and
// password, as a service worker that restarts has
async function watcherOf(p, from = null) {
  const { makeMailWatch } = await import('../src/mail-watch.js');
  const { sealWithKey, openWithKey } = await import('../src/core/vault.js');
  const L = from ? from.L : fakeStore(), S = from ? from.S : fakeStore();
  const keyRaw = from ? from.keyRaw : Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  await S.set({ keyRaw });
  const added = [];
  const watch = { settings: async () => ({ watch: true, desktop: false, mail: true }), saltOf: async () => 'ab'.repeat(32), add: async (items) => { added.push(...items); } };
  const w = makeMailWatch({
    L, S, sealWithKey, openWithKey, watch, activityTurn: (fn) => fn(), rpcUrl: async () => 'https://rpc.test/',
    current: async () => ({ s: { keyRaw }, account: p.account, address: p.account.address }),
  });
  if (!from) await w.list({ start: true });
  return { w, L, S, keyRaw, added };
}
// a head part that opens for nobody (8,192 bytes, kind a1): what a flood of junk posted through the relay looks like
const JUNK = '0xa1ff' + '00'.repeat(8190);
const OTHER = '0x' + '12'.repeat(20); // a contract that is not the chat contract
// the calls of the relay check; the windows of eth_getLogs, in the order asked
const RELAY_ASKS = new Set(['eth_getTransactionByHash', 'eth_getBlockReceipts']);
const windowsOf = (log) => log.filter(([m]) => m === 'eth_getLogs').map(([, p]) => [parseInt(p[0].fromBlock, 16), parseInt(p[0].toBlock, 16)]);

test('the mail texts are frozen, and the wallet\'s mail cryptography is the reading half of the site\'s, function by function', () => {
  const A = '0x' + 'ab'.repeat(20);
  assert.equal(mc.mailKeyText(A), 'OysBio Mail key\n\nSign this text to open your mailbox on this device. It costs nothing and sends no transaction.\nSign it only on email.oys.bio: a site that has this signature can read your mail.\n\nAddress: 0xabababababababababababababababababababab\nVersion: 1');
  assert.equal(mc.createText({ name: 'arnold07', address: A, bundleHash: '0x' + 'cd'.repeat(32), issued: 1798200000 }), 'OysBio Mail: create my mailbox\nMailbox: arnold07@oys.bio\nAddress: 0xabababababababababababababababababababab\nMail key: 0xcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd\nNetwork: OysBio Chain 69797\nIssued: 2026-12-25T12:00:00Z\nThis signature sends no transaction and costs nothing.');
  const mine = chunks(read(SRC, 'core', 'mail-crypto.js')), theirs = chunks(read(HERE, 'ref', 'mail-crypto.mjs'));
  assert.ok(mine.size > 80, `${mine.size} declarations`);
  for (const [name, body] of mine) {
    if (name === 'inflateBounded') continue; // the one function written anew: DecompressionStream instead of fflate
    assert.ok(theirs.has(name), `${name} is not in the site's file`);
    assert.equal(syncOf(body), syncOf(theirs.get(name)), `${name} differs from the site's`);
  }
  // nothing that seals, packs or writes is in the wallet
  for (const name of ['sealMail', 'packContent', 'keyRecord', 'blobEncrypt', 'loginText', 'edSign']) assert.ok(!mine.has(name), name);
  // the bound against deflate bombs stays
  assert.match(mine.get('inflateBounded'), /new DecompressionStream\('deflate-raw'\)[\s\S]*if \(total > max\) \{\s+await reader\.cancel\(\)/);
  assert.match(mine.get('openBody'), /await inflateBounded\(packed\.subarray\(65\), MAX_JSON\)/);
});

test('the reference copy is the mail-panel file but its fflate import', (t) => {
  if (!fs.existsSync(SITE)) return t.skip('mail-panel is not next to the wallet');
  const copy = read(HERE, 'ref', 'mail-crypto.mjs').split('\n').slice(3).join('\n').replace(/\/\/ test copy only:[\s\S]*?\n\}\n/, "import { deflateSync, Inflate } from 'fflate';\n");
  assert.equal(copy, fs.readFileSync(SITE, 'utf8').replace(/\r/g, ''), 'mail-panel/server/shared/mail-crypto.mjs changed: copy it again to test/ref/ (only the fflate import replaced) and compare src/core/mail-crypto.js');
});

test('the wallet makes the very mail keys the site makes, from one signature of the frozen text', async () => {
  const arnold = person('arnold07'), kirana = person('kirana21');
  assert.equal(arnold.low, '0xd2323f712ca0b091881c09b9c87b42eb964a2bd3');
  for (const p of [arnold, kirana]) {
    const sig = await p.account.signMessage({ message: mc.mailKeyText(p.low) });
    const w = mc.keysFrom(sig, p.low), r = ref.keysFrom(sig, p.low);
    assert.equal(w.hash, r.hash);
    assert.equal(w.bundleHex, r.bundleHex);
    if (p === arnold) assert.equal(w.hash, '0x91040e8f36ac22834f8937414e517778dad4ad56967565ba4d9d3ba1486ea7be'); // fixed: a change here loses every mailbox
    assert.throws(() => mc.keysFrom(sig, (p === arnold ? kirana : arnold).low), /not from this account/);
  }
});

test('events and selectors: the contract\'s own, decoded strictly, walked back by their links', () => {
  assert.equal(mi.SEALED_TOPIC, toEventSelector('Sealed(bytes32,bytes,uint64)'));
  assert.equal(mi.SEL_LAST_SEALED, toFunctionSelector('lastSealed()'));
  assert.equal(mi.SEL_ADDRESS_OF, toFunctionSelector('addressOf(string)'));
  const chain = chainOf(), part = '0xa1' + '00'.repeat(8191), small = '0x0102';
  chain.post(870000, [part]);
  chain.post(880000, [part, '0xa201' + '00'.repeat(8190)]);
  const recs = chain.events.map(mi.decodeSealed);
  assert.ok(recs.every(Boolean));
  assert.deepEqual(recs.map((r) => [r.block, r.index, r.previous]), [[870000, 0, 0], [880000, 0, 870000], [880000, 1, 880000]]);
  assert.equal(mi.partKind(recs[0]), 'head'); assert.equal(mi.partKind(recs[2]), 'part');
  assert.equal(recs[0].key, `${recs[0].tx}:0`);
  // not the contract, not the event, removed, cut short: nothing
  const e = chain.events[0];
  for (const bad of [{ ...e, address: '0x' + '11'.repeat(20) }, { ...e, topics: [keccak256(stringToHex('x')), e.topics[1]] }, { ...e, topics: [e.topics[0]] }, { ...e, removed: true }, { ...e, data: e.data.slice(0, -64) }, { ...e, transactionHash: '0x12' }, null, 7]) assert.equal(mi.decodeSealed(bad), null);
  assert.equal(mi.partKind(mi.decodeSealed({ ...e, data: encodeAbiParameters([{ type: 'bytes' }, { type: 'uint64' }], [small, 0n]) })), null);
  // linked: the walk jumps over the empty blocks; a broken link reads the next window instead
  const all = recs;
  assert.deepEqual(mi.walkStep(all, { from: 875001, to: 880000 }), { list: [all[2], all[1]], top: true, chained: true, next: 870000 });
  assert.equal(mi.walkStep([{ ...all[2], previous: 1 }, all[1]], { from: 875001, to: 880000 }).next, 875000);
  assert.equal(mi.walkStep(all, { from: 875001, to: 879999 }).top, false);
  assert.deepEqual(mi.windowOf(880000, 818000), { from: 875001, to: 880000 });
  assert.deepEqual(mi.windowOf(819000, 818000), { from: 818000, to: 819000 });
});

test('a message is found by its view tag and opened with the account\'s keys; one for somebody else is not', async () => {
  const arnold = person('arnold07'), kirana = person('kirana21'), stranger = person('stranger1');
  const [ka, kk, ks] = await Promise.all([keysOf(arnold), keysOf(kirana), keysOf(stranger)]);
  const chain = chainOf();
  const body = 'Hello arnold07,\nsee you on Friday.';
  chain.post(880000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s: 'Friday', txt: body, a: [attachment('plan.pdf', 2048)] }), { e: kk.e, to: ka }));
  chain.post(881000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'stranger1@oys.bio', s: 'Not yours', txt: 'secret' }), { e: kk.e, to: ks }));
  // long enough for two parts or more (hex does not pack below half)
  const long = Array.from({ length: 2400 }, (_, i) => keccak256(stringToHex(String(i))).slice(2, 10)).join(' ');
  chain.post(882000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s: 'Long', txt: long }), { e: kk.e, to: ka }));
  const recs = chain.events.map(mi.decodeSealed);
  const heads = recs.filter((r) => mi.partKind(r) === 'head');
  assert.equal(heads.length, 3);
  const opened = [];
  for (const r of heads) {
    const h = mc.headOf(r.data), slot = mc.matchHead(ka, h);
    const parts = mi.partsOf(r, recs.filter((x) => x.tx === r.tx), h.P, (p0, p, i) => mc.continuationOk(p0, p, i));
    assert.ok(parts, 'all parts found');
    // a 2-byte tag can match a stranger's message by chance: then the message itself does not open
    opened.push(slot < 0 ? null : await mc.openMail(parts, ka, slot));
  }
  const [mine, theirs, longOne] = opened;
  assert.equal(theirs, null);
  assert.equal(await mc.openMail(mi.partsOf(heads[1], recs, 1, () => true), ka), null);
  assert.equal(mine.content.s, 'Friday'); assert.equal(mine.content.txt, body); assert.equal(mine.kind, 1);
  assert.equal(mc.verifySigner(mine, { senderBundle: kk.bundle }), 'wallet');
  assert.equal(mc.verifySigner(mine, { senderBundle: ka.bundle }), 'bad');
  assert.ok(longOne.parts >= 2); assert.equal(longOne.content.txt, long);
  // a part changed or missing: nothing opens
  const r = heads[2], same = recs.filter((x) => x.tx === r.tx), h = mc.headOf(r.data);
  const parts = mi.partsOf(r, same, h.P, (p0, p, i) => mc.continuationOk(p0, p, i));
  const changed = [...parts]; changed[1] = changed[1].slice(0, 200) + (changed[1][200] === '0' ? '1' : '0') + changed[1].slice(201);
  assert.equal(await mc.openMail(changed, ka), null);
  assert.equal(mi.partsOf(r, same.filter((x) => x.index === r.index), h.P, (p0, p, i) => mc.continuationOk(p0, p, i)), null);
  // mail from outside: signed by the gateway only
  const gw = ref.keysFromSeed(new Uint8Array(128).fill(9));
  const out = sealedHex(mailOf({ fromMail: 'news@example.com', fromName: 'Weekly news', to: 'arnold07@oys.bio', s: 'Hello', h: '<p>Hi</p>', x: { via: 'gateway', spf: 'pass', dkim: 'pass', dmarc: 'pass' }, dr: [{ n: 'big.zip', s: 30000000, r: 'size' }] }), { kind: 2, e: gw.e, to: ka });
  const o = await mc.openMail(out, ka);
  assert.equal(o.kind, 2); assert.equal(o.content.f.a, null);
  assert.equal(mc.verifySigner(o, { gatewayE: gw.E }), 'gateway');
  assert.equal(mc.verifySigner(o, { gatewayE: mi.GATEWAY_E }), 'bad');
  assert.equal(mc.verifySigner(o, { senderBundle: kk.bundle }), 'bad');
  // a key record names a mailbox, with a signature of the account
  const kr = mc.readKeyRecord(await keyRecordOf(kirana, kk, NOW - 100));
  assert.deepEqual([kr.address, kr.name, kr.valid, kr.usable, kr.bundleHash, kr.chainId], [kirana.low, 'kirana21', true, true, kk.hash, 69797]);
});

test('what is shown is plain text: HTML becomes text without scripts, styles or pictures, and every character is escaped', () => {
  const html = '<html><head><title>Page title</title><style>p{color:red}</style></head><body><script>alert(1)</script><p>Hello <b>arnold07</b>,</p>'
    + '<img src="https://tracker.example/x.gif" alt="logo"><img src="https://tracker.example/y.gif"><ul><li>one</li><li>two</li></ul>'
    + '<a href="javascript:alert(2)">click</a> <a href="https://oys.bio/x?a=1&amp;b=2">site</a> <a href="mailto:kirana21@oys.bio">kirana21@oys.bio</a>'
    + '<!-- <script>alert(3)</script> --><svg><text>drawn words</text></svg><iframe src="https://evil.example"></iframe>&lt;b&gt;bold&lt;/b&gt; &#x41;&amp;lt;</body></html>';
  const { text } = mi.htmlToText(html);
  for (const no of ['alert', 'color', 'tracker', 'javascript', 'evil', 'drawn words', 'Page title', '<img', '<a ', '<p>']) assert.ok(!text.includes(no), `${no} in ${JSON.stringify(text)}`);
  for (const yes of ['Hello arnold07,', '[logo]', '• one', '• two', 'click', 'site [https://oys.bio/x?a=1&b=2]', '<b>bold</b>', 'A&lt;']) assert.ok(text.includes(yes), `${yes} not in ${JSON.stringify(text)}`);
  assert.ok(!text.includes('kirana21@oys.bio [')); // a link that says its own target is not said twice
  // an element left open drops the rest
  assert.equal(mi.htmlToText('<p>Hi</p><script>alert(1)<p>more').text, 'Hi');
  assert.equal(mi.htmlToText('<style>p{}').text, '');
  // one pass: a long run of tags stays fast
  const t0 = Date.now();
  mi.htmlToText('<a href="https://x.example/">x</a><div>'.repeat(20000) + '<a href="https://x.example/">' + 'y'.repeat(100000));
  assert.ok(Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  // text is escaped whole; control and direction characters go; long text is cut
  const esc = String(mi.textHtml('<img src=x onerror="alert(1)"> & \' ` ='));
  assert.ok(!/[<>"'`]/.test(esc.replace(/&(amp|lt|gt|quot|#39|#96|#61);/g, '')), esc);
  assert.equal(esc, '&lt;img src&#61;x onerror&#61;&quot;alert(1)&quot;&gt; &amp; &#39; &#96; &#61;');
  assert.equal(mi.cleanText('a\u202eb\u200bc\u0007d\r\n\r\n\r\n\r\ne').text, 'abcd\n\ne');
  const cut = mi.cleanText('word '.repeat(3000));
  assert.ok(cut.more && cut.text.length <= mi.TEXT_MAX + 1 && cut.text.endsWith('…'));
  assert.equal(mi.oneLine('a\nb\u202ec'), 'a bc');
  // the body: the text part first, else the HTML made text, else stored with OysBio Mail
  assert.deepEqual(mi.bodyOf({ txt: 'plain', h: '<b>html</b>' }), { text: 'plain', more: false, from: 'text' });
  assert.deepEqual(mi.bodyOf({ txt: '', h: '<b>html</b>' }), { text: 'html', more: false, from: 'html' });
  assert.deepEqual(mi.bodyOf({ txt: '', h: null, tb: { id: 'x' } }), { text: '', more: true, from: 'stored' });
  assert.deepEqual(mi.bodyOf({}), { text: '', more: false, from: 'empty' });
  assert.equal(mi.sizeWords(2048), '2 KB'); assert.equal(mi.sizeWords(1), '1 byte'); assert.equal(mi.sizeWords(3 * 1024 * 1024), '3 MB');
});

test('senders: mail from outside is marked, a wallet\'s name shows only when OysBio Names confirms it', () => {
  const fa = person('kirana21').low;
  const outside = mi.senderOf({ out: true, fn: 'Weekly news', fm: 'news@example.com', auth: { spf: 'pass', dkim: 'pass', dmarc: 'fail' } });
  assert.equal(outside.name, 'Weekly news'); assert.equal(outside.address, 'news@example.com');
  assert.deepEqual(outside.marks.map((m) => m.text), ['From outside OysBio', 'Failed the sender check']);
  // outside mail that claims an @oys.bio address is still outside
  assert.equal(mi.senderOf({ out: true, fn: '', fm: 'arnold07@oys.bio' }).marks[0].text, 'From outside OysBio');
  assert.equal(mi.senderOf({ out: false, fa, fm: 'kirana21@oys.bio', nm: true, sig: 'wallet' }).name, 'kirana21@oys.bio');
  const unconfirmed = mi.senderOf({ out: false, fa, fm: 'kirana21@oys.bio', nm: false, sig: 'wallet' });
  assert.equal(unconfirmed.name, `${fa.slice(0, 6)}…${fa.slice(-4)}`); assert.equal(unconfirmed.address, 'Says kirana21@oys.bio');
  assert.equal(unconfirmed.marks[0].text, 'Name not confirmed');
  assert.deepEqual(mi.senderOf({ out: false, fa, fm: 'kirana21@oys.bio', nm: true, sig: 'unverified' }).marks.map((m) => m.text), ['Sender not verified']);
  assert.equal(mi.authWords({ spf: 'pass', dkim: '<b>x</b>', dmarc: 'none' }), 'SPF pass · DKIM unknown · DMARC none');
});

// the relay posts sealed copies that any mailbox built, so another mailbox can write kirana21's address and name into a message
// signed with its own key. Until kirana21's mail key checks out the message is 'pending' or 'unverified', and neither the list
// row nor the message may then read as kirana21@oys.bio, even though kirana21 holds that name.
test('senders: an unverified sender never shows the name it claims, even a name the claimed address holds', () => {
  const fa = person('kirana21').low, short = `${fa.slice(0, 6)}…${fa.slice(-4)}`;
  for (const sig of ['unverified', 'pending']) {
    const s = mi.senderOf({ out: false, fa, fm: 'kirana21@oys.bio', nm: true, sig });
    assert.equal(s.name, short, sig);
    assert.equal(s.address, 'Says kirana21@oys.bio', sig);
    assert.ok(!s.marks.some((x) => x.tone === 'ok'), sig);
    assert.equal(s.marks.length, 1, sig);
  }
  // checked by the sender's mail key: the name, as before
  const ok = mi.senderOf({ out: false, fa, fm: 'kirana21@oys.bio', nm: true, sig: 'wallet' });
  assert.equal(ok.name, 'kirana21@oys.bio'); assert.equal(ok.address, short); assert.deepEqual(ok.marks, []);
  // the list row of the popup uses senderOf(m).name: the row of an unverified message carries the address, not the name
  const row = read(SRC, 'popup-mail.js').match(/function rowHtml\(m\) \{[\s\S]*?\n {2}\}/);
  assert.ok(row && /const who = senderOf\(m\)/.test(row[0]) && /h\.esc\(who\.name\)/.test(row[0]), 'rowHtml shows senderOf(m).name');
});

test('notifications: a first look announces nothing; an entry and an alert never name the sender or the subject', () => {
  const me = person('arnold07').low, kirana = person('kirana21').low;
  const found = [
    { k: '0x' + '1'.repeat(64) + ':0', b: 900000, fa: kirana, fm: 'kirana21@oys.bio', fn: 'Kirana', s: 'Secret plans', text: 'the text' },
    { k: '0x' + '2'.repeat(64) + ':0', b: 900001, fa: null, fm: 'news@example.com', fn: 'Weekly news', s: 'Spring offer', out: true },
    { k: '0x' + '3'.repeat(64) + ':0', b: 900002, fa: me, fm: 'arnold07@oys.bio', s: 'To myself' },
  ];
  const idOf = (c, kind, key) => `${c}:${kind}:${key.slice(2, 10)}`;
  assert.deepEqual(mi.mailItems(found, { first: true, me, box: 'arnold07', idOf }), []);
  const items = mi.mailItems(found, { first: false, me: me.toUpperCase(), box: 'arnold07', idOf });
  assert.equal(items.length, 2); // never the account's own
  for (const i of items) assert.deepEqual(Object.keys(i).sort(), ['account', 'block', 'box', 'chainId', 'id', 'kind']);
  assert.equal(mi.mailItems(found, { first: false, me, box: '<b>x</b>', idOf })[0].box, null);
  const words = JSON.stringify([...items.map(alertOf), ...items.map(wordsOf), alertOfMany(items)]);
  for (const no of ['kirana', 'Kirana', 'Secret', 'news@', 'Weekly', 'Spring offer', 'the text', kirana.slice(2, 8)]) assert.ok(!words.includes(no), `${no} in ${words}`);
  assert.deepEqual(alertOf(items[0]), { title: 'New email', message: 'For arnold07@oys.bio. Open Email in OysBio Wallet to read it.' });
  assert.deepEqual(alertOfMany(items), { title: '2 new emails', message: 'For arnold07@oys.bio. Open Email in OysBio Wallet to read them.' });
  assert.deepEqual(wordsOf({ ...items[0], box: null }), { title: 'New email', line: 'In your OysBio mailbox', net: 'OysBio Chain' });
  // even an entry that carried more (an old list, a bug) words nothing of it
  const extra = { ...items[0], from: kirana, preview: 'Secret plans', subject: 'Secret plans' };
  assert.ok(!JSON.stringify([alertOf(extra), wordsOf(extra)]).includes('Secret'));
  assert.ok(!JSON.stringify(alertOf(extra)).includes(kirana.slice(2, 8)));
  assert.equal(alertOfMany([...items, { kind: 'private', chainId: 69797 }]).message, 'Messages, email or private transfers. Open the wallet to see them.');
  // counted until the Email tab is seen, and only mail is marked there
  assert.ok(KINDS.includes('mail'));
  const list = [...items, { id: 'c1', kind: 'private', chainId: 69797 }];
  assert.equal(badgeText(list), '3');
  assert.equal(badgeText(markRead(list, { chainId: 69797, view: 'mail' })), '1');
  assert.equal(badgeText(markRead(list, { chainId: 69797, view: 'chat' })), '2');
});

test('the background reads only accounts whose Email tab was opened, finds new mail after a first look that announces nothing, and a reset writes nothing back', async () => {
  const { makeMailWatch } = await import('../src/mail-watch.js');
  const { sealWithKey, openWithKey } = await import('../src/core/vault.js');
  const arnold = person('arnold07'), kirana = person('kirana21'), stranger = person('stranger1');
  const [ka, kk, ks] = await Promise.all([keysOf(arnold), keysOf(kirana), keysOf(stranger)]);
  const keyRaw = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  const chain = chainOf(), holders = { arnold07: arnold.low, kirana21: kirana.low, stranger1: stranger.low };
  const hooks = {}, asked = fakeRpc(chain, holders, hooks);
  // the history: both mailboxes, then one message for the reader and one for a stranger
  chain.post(870000, [await keyRecordOf(arnold, ka, NOW - 9000)]);
  chain.post(880000, [await keyRecordOf(kirana, kk, NOW - 8000)]);
  chain.post(885000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'stranger1@oys.bio', s: 'Not for arnold07', txt: 'no' }), { e: kk.e, to: ks }));
  chain.post(890000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s: 'Old news', txt: 'From before.', d: NOW - 5000 }), { e: kk.e, to: ka }));

  const L = fakeStore(), S = fakeStore(), added = [];
  await S.set({ keyRaw });
  let unlocked = true, mailOn = true;
  const watch = { settings: async () => ({ watch: true, desktop: false, mail: mailOn }), saltOf: async () => 'ab'.repeat(32), add: async (items) => { added.push(...items); } };
  const w = makeMailWatch({
    L, S, sealWithKey, openWithKey, watch, activityTurn: (fn) => fn(), rpcUrl: async () => 'https://rpc.test/',
    current: async () => (unlocked ? { s: { keyRaw }, account: arnold.account, address: arnold.account.address } : { s: {}, account: null, address: null }),
  });

  // never opened: nothing is asked of the network, nothing is kept
  await w.look();
  await w.look({ manual: true });
  assert.deepEqual(asked, []);
  assert.deepEqual(await w.list(), { off: true });
  unlocked = false;
  assert.deepEqual(await w.list({ start: true }), { locked: true });
  unlocked = true;

  // the tab opens: the first look reads back, keeps what it finds as read, and announces nothing
  const r0 = await w.list({ start: true });
  assert.equal(r0.on, true); assert.equal(r0.first, true); assert.deepEqual(r0.list, []);
  await w.look({ manual: true });
  const r1 = await w.list();
  assert.equal(r1.first, false); assert.equal(r1.history.done, true); assert.equal(r1.err, null);
  assert.equal(r1.box, 'arnold07'); assert.equal(r1.boxHeld, true);
  assert.equal(r1.list.length, 1);
  assert.deepEqual([r1.list[0].s, r1.list[0].read, r1.list[0].sig, r1.list[0].nm, r1.list[0].fm], ['Old news', true, 'wallet', true, 'kirana21@oys.bio']);
  assert.equal(r1.unread, 0);
  assert.deepEqual(added, []);
  // kept sealed, under a name that is not the address; beside it only the public mail keys of other mailboxes seen on the chain
  assert.deepEqual([...L.m.keys()].sort(), ['mail:' + markOf(69797, arnold.low), 'mailDir'].sort());
  const kept = JSON.stringify(L.m.get('mail:' + markOf(69797, arnold.low)));
  for (const no of ['Old news', 'From before', 'kirana21', arnold.low.slice(2), kirana.low.slice(2)]) assert.ok(!kept.includes(no), no);
  const everything = JSON.stringify([...L.m.entries()]);
  for (const no of ['Old news', 'From before', arnold.low.slice(2)]) assert.ok(!everything.includes(no), no);
  assert.deepEqual(Object.keys(L.m.get('mailDir')), [kirana.low]);

  // new mail: for the reader (HTML), for a stranger, and one for the reader that the relay did not post
  const html = '<style>b{}</style><script>alert(1)</script><p>Lunch at <b>noon</b>?</p><img src="https://tracker.example/p.gif">';
  chain.post(900000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', fromName: 'Kirana', to: 'arnold07@oys.bio', s: 'Lunch on Friday', h: html, a: [attachment('menu.pdf', 4096)] }), { e: kk.e, to: ka }));
  chain.post(900000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'stranger1@oys.bio', s: 'Also not for arnold07', txt: 'no' }), { e: kk.e, to: ks }));
  chain.post(900000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s: 'Forged', txt: 'not by the relay' }), { e: kk.e, to: ka }), stranger.low);
  await w.look({ manual: true });
  assert.equal(added.length, 1);
  assert.deepEqual(Object.keys(added[0]).sort(), ['account', 'block', 'box', 'chainId', 'id', 'kind']);
  assert.deepEqual([added[0].kind, added[0].chainId, added[0].account, added[0].box, added[0].block], ['mail', 69797, arnold.low, 'arnold07', 900000]);
  assert.match(added[0].id, /^69797:mail:[0-9a-f]{32}$/); // under the device's salt: not the transaction
  const alert = JSON.stringify([alertOf(added[0]), wordsOf(added[0])]);
  for (const no of ['Kirana', 'kirana21', 'Lunch', 'noon', kirana.low.slice(2, 8)]) assert.ok(!alert.includes(no), no);
  const r2 = await w.list();
  assert.equal(r2.unread, 1);
  assert.deepEqual(r2.list.map((m) => m.s), ['Lunch on Friday', 'Old news']); // newest first; neither the forged one nor stranger1's
  assert.deepEqual([r2.list[0].read, r2.list[0].att, r2.list[0].fn], [false, 1, 'Kirana']);

  // opened: plain text, marked read
  const o = await w.open({ key: r2.list[0].k });
  assert.equal(o.message.from, 'html'); assert.equal(o.message.read, true);
  assert.equal(o.message.text, 'Lunch at noon?');
  assert.deepEqual(o.message.att, [{ n: 'menu.pdf', sz: 4096 }]);
  assert.equal((await w.list()).unread, 0);
  await assert.rejects(w.open({ key: '0x' + '9'.repeat(64) + ':0' }), /no longer here/);

  // nothing new: one call to the chain
  asked.length = 0;
  await w.look({ manual: true });
  assert.deepEqual(asked, ['eth_call']);
  // the switch "New email" off: no look at all
  mailOn = false; asked.length = 0;
  await w.look();
  assert.deepEqual(asked, []);
  mailOn = true;

  // a new password: the state is sealed again under the new key, the same inside; nothing else is taken, and a state that does not open is left out
  const k1 = 'mail:' + markOf(69797, arnold.low), broken = 'mail:' + 'f'.repeat(24);
  const newKey = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64');
  await L.set({ [broken]: { v: 1, iv: 'AAAAAAAAAAAAAAAA', ct: 'AAAA' } });
  asked.length = 0;
  const moved = await w.resealed(keyRaw, newKey);
  assert.deepEqual(asked, []);
  assert.deepEqual(Object.keys(moved), [k1]);
  assert.deepEqual(await openWithKey(newKey, moved[k1]), await openWithKey(keyRaw, L.m.get(k1)));
  await assert.rejects(openWithKey(keyRaw, moved[k1]));
  L.m.delete(broken);

  // a reset while a look reads the chain: the look writes nothing back, announces nothing
  chain.post(910000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s: 'After the reset', txt: 'x' }), { e: kk.e, to: ka }));
  let release, reached;
  const atLogs = new Promise((res) => { reached = res; });
  hooks.logs = () => { reached(); return new Promise((res) => { release = res; }); };
  const busy = w.look({ manual: true });
  await atLogs;
  w.forget();
  await L.clear(); // as background.js reset does, right after mail.forget()
  hooks.logs = null;
  release();
  await busy;
  assert.equal(L.m.size, 0);
  assert.equal(added.length, 1);
  assert.deepEqual(await w.list(), { off: true });
});

// Every reader of a window asks the RPC the same, in the relay check and when a message that waited for its sender's key is
// opened again, so the RPC does not learn which mail is the account's. The forged mail the relay did not post is still refused.
test('the relay check asks the RPC the same for every account, whatever opens; mail the relay did not post to the chat contract is refused', async () => {
  const arnold = person('arnold07'), kirana = person('kirana21'), stranger = person('stranger1'), nobody = person('nobody99');
  const [ka, kk, ks] = await Promise.all([keysOf(arnold), keysOf(kirana), keysOf(stranger)]);
  const chain = chainOf(), holders = { arnold07: arnold.low, kirana21: kirana.low, stranger1: stranger.low };
  let log = [];
  fakeRpc(chain, holders, { call: (method, params) => log.push([method, params]) });
  chain.post(870000, [await keyRecordOf(arnold, ka, NOW - 9000)]);
  chain.post(871000, [await keyRecordOf(kirana, kk, NOW - 8000)]);
  chain.post(872000, [await keyRecordOf(stranger, ks, NOW - 7000)]);
  const forged = (s) => sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s, txt: 'not by the relay' }), { e: kk.e, to: ka });
  const heads = [
    chain.post(880000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s: 'For arnold07', txt: 'hi' }), { e: kk.e, to: ka })),
    chain.post(881000, sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'stranger1@oys.bio', s: 'For stranger1', txt: 'hi' }), { e: kk.e, to: ks })),
    chain.post(882000, [JUNK]), chain.post(882000, [JUNK]),
    chain.post(883000, forged('Forged by another account'), stranger.low),
    chain.post(883000, forged('Forged through another contract'), mi.MAIL_RELAY, OTHER),
    chain.post(884000, [JUNK], stranger.low),
  ];
  const seen = {};
  for (const p of [arnold, stranger, nobody]) {
    log = [];
    const { w } = await watcherOf(p);
    await w.look({ manual: true });
    const r = await w.list();
    assert.equal(r.err, null, p.label); assert.equal(r.history.done, true, p.label);
    seen[p.label] = { r, log };
  }
  // the same relay calls, the same windows, for the account with mail, the one with other mail, and one without a mailbox:
  // every transaction of the window that holds a head, whoever posted it, and never a receipt of one message
  const relayOf = (l) => l.filter(([m]) => RELAY_ASKS.has(m)).map((c) => JSON.stringify(c)).sort();
  const every = heads.map((tx) => JSON.stringify(['eth_getTransactionByHash', [tx]])).sort();
  for (const who of ['arnold07', 'stranger1', 'nobody99']) {
    assert.deepEqual(relayOf(seen[who].log), every, who);
    assert.deepEqual(windowsOf(seen[who].log), [[879001, 884000], [867001, 872000]], who); // the recheck of this look needed no read
    assert.ok(!seen[who].log.some(([m]) => m === 'eth_getTransactionReceipt'), who);
  }
  // what each one opened, checked by the sender's mail key; neither forged copy
  assert.deepEqual(seen.arnold07.r.list.map((m) => [m.s, m.sig, m.nm]), [['For arnold07', 'wallet', true]]);
  assert.deepEqual(seen.stranger1.r.list.map((m) => [m.s, m.sig, m.nm]), [['For stranger1', 'wallet', true]]);
  assert.deepEqual(seen.nobody99.r.list, []);
  // OysBio Names in batches, with names of other mailboxes mixed in (the stranger is in no mail of the reader)
  const names = seen.arnold07.log.filter(([m, p]) => m === 'eth_call' && p[0].to === mi.MAIL_NAMES).map(([, p]) => nameIn(p));
  assert.ok(names.includes('kirana21') && names.includes('arnold07') && names.includes('stranger1'), names.join(' '));
});

test('the relay check: at most TX_LOOK credits a look, newest block first; the rest waits for the next look and is never let through', async () => {
  const { MAIL_WATCH_LIMITS: X } = await import('../src/mail-watch.js');
  assert.deepEqual([X.TX_LOOK, X.WHOLE_AT, X.BATCH, X.BATCH_COST], [100, 10, 40, 50]);
  const arnold = person('arnold07'), kirana = person('kirana21'), stranger = person('stranger1');
  const [ka, kk] = await Promise.all([keysOf(arnold), keysOf(kirana)]);
  const chain = chainOf(), holders = { arnold07: arnold.low, kirana21: kirana.low, stranger1: stranger.low };
  let log = [];
  const batches = [];
  fakeRpc(chain, holders, { call: (method, params) => log.push([method, params]), batch: (methods) => batches.push(methods) });
  chain.post(870000, [await keyRecordOf(arnold, ka, NOW - 9000)]);
  chain.post(871000, [await keyRecordOf(kirana, kk, NOW - 8000)]);
  const a = await watcherOf(arnold);
  await a.w.look({ manual: true });
  let r = await a.w.list();
  assert.equal(r.history.done, true); assert.deepEqual(r.list, []);
  const mail = (s) => sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s, txt: s }), { e: kk.e, to: ka });
  // a message, then a flood of 120 heads posted through the relay that open for nobody, one block each
  const mailTx = chain.post(900000, mail('Under the flood'));
  const flood = [];
  for (let b = 900001; b <= 900120; b++) flood.push(chain.post(b, [JUNK]));
  const byHash = (l) => l.filter(([m]) => m === 'eth_getTransactionByHash').map(([, p]) => p[0]);
  const credits = (l) => l.reduce((s, [m]) => s + (m === 'eth_getBlockReceipts' ? 10 : m === 'eth_getTransactionByHash' ? 1 : 0), 0);
  log = [];
  await a.w.look({ manual: true });
  const look2 = byHash(log);
  assert.ok(credits(log) <= X.TX_LOOK, `${credits(log)} credits`);
  assert.equal(look2.length, X.TX_LOOK - X.WHOLE_AT); // the last WHOLE_AT credits wait for a block a node did not find by hash
  assert.deepEqual([...look2].sort(), flood.slice(-look2.length).sort()); // the newest blocks
  assert.deepEqual(a.added, []);
  r = await a.w.list();
  assert.equal(r.err, null); assert.deepEqual(r.list, []);
  // the next look, in a service worker that restarted (no answer remembered), goes on where the last one stopped and finds the mail
  const b = await watcherOf(arnold, a);
  log = [];
  await b.w.look({ manual: true });
  const look3 = byHash(log);
  assert.deepEqual([...look3].sort(), [mailTx, ...flood.slice(0, flood.length - look2.length)].sort());
  assert.equal(new Set([...look2, ...look3]).size, look2.length + look3.length); // no transaction asked twice
  assert.equal(b.added.length, 1);
  r = await b.w.list();
  assert.deepEqual(r.list.map((m) => [m.s, m.sig, m.read]), [['Under the flood', 'wallet', false]]);
  // JSON-RPC batches within what rpc.oys.bio takes at once
  const cost = { eth_call: 5, eth_getLogs: 10, eth_getBlockReceipts: 10 };
  assert.ok(batches.some((ms) => ms.length === X.BATCH));
  for (const ms of batches) {
    assert.ok(ms.length <= X.BATCH, `${ms.length} calls`);
    assert.ok(ms.reduce((s, m) => s + (cost[m] || 1), 0) <= X.BATCH_COST, ms.join(' '));
  }
  // a block with WHOLE_AT heads or more is asked whole, once: its receipts name who posted each, and only the relay's mail counts
  for (let i = 0; i < 12; i++) chain.post(900200, [JUNK]);
  chain.post(900200, mail('In a full block'));
  chain.post(900200, mail('Forged by another account'), stranger.low);
  chain.post(900200, mail('Forged through another contract'), mi.MAIL_RELAY, OTHER);
  log = [];
  await b.w.look({ manual: true });
  assert.deepEqual(log.filter(([m]) => RELAY_ASKS.has(m)), [['eth_getBlockReceipts', [toHex(900200)]]]);
  assert.equal(b.added.length, 2);
  r = await b.w.list();
  assert.equal(r.err, null);
  assert.deepEqual(r.list.map((m) => [m.s, m.sig]), [['In a full block', 'wallet'], ['Under the flood', 'wallet']]);
});

test('a message kept as "Checking the sender" opens again from a whole window of events, never from its own transaction', async () => {
  const arnold = person('arnold07'), kirana = person('kirana21');
  const [ka, kk] = await Promise.all([keysOf(arnold), keysOf(kirana)]);
  const chain = chainOf(), holders = { arnold07: arnold.low, kirana21: kirana.low };
  let log = [];
  fakeRpc(chain, holders, { call: (method, params) => log.push([method, params]) });
  const mail = (s) => sealedHex(mailOf({ from: kirana.low, fromMail: 'kirana21@oys.bio', to: 'arnold07@oys.bio', s, txt: `${s}, in full.` }), { e: kk.e, to: ka });
  chain.post(905000, [await keyRecordOf(arnold, ka, NOW - 9000)]);
  chain.post(910000, [await keyRecordOf(kirana, kk, NOW - 8000)]);
  for (const b of [915000, 920000, 925000, 930000, 935000, 940000]) chain.post(b, [JUNK]);
  chain.post(942000, mail('Second'));
  chain.post(945000, [JUNK]);
  chain.post(950000, mail('First'));
  // the first look reads eight windows: both messages, but not kirana21's mail key yet
  const a = await watcherOf(arnold);
  await a.w.look({ manual: true });
  let r = await a.w.list();
  assert.equal(r.history.done, false);
  assert.deepEqual(r.list.map((m) => [m.s, m.sig]), [['First', 'pending'], ['Second', 'pending']]);
  // the next look, in a service worker that restarted: the key is found, and each message opens again from the events of its window
  const b = await watcherOf(arnold, a);
  log = [];
  await b.w.look({ manual: true });
  r = await b.w.list();
  assert.equal(r.err, null); assert.equal(r.history.done, true);
  assert.deepEqual(r.list.map((m) => [m.s, m.sig]), [['First', 'wallet'], ['Second', 'wallet']]);
  assert.ok(!log.some(([m]) => m === 'eth_getTransactionReceipt' || RELAY_ASKS.has(m)), log.map(([m]) => m).join(' '));
  // the history, then the newest window (not complete yet) and the aligned window of the older message
  assert.deepEqual(windowsOf(log), [[905001, 910000], [900001, 905000], [945001, 950000], [940000, 944999]]);
  const o = await b.w.open({ key: r.list[1].k });
  assert.equal(o.message.text, 'Second, in full.');
});

test('texts of OysBio Mail are signed for email.oys.bio only, word for word, for the account they name', async () => {
  const arnold = person('arnold07'), ka = await keysOf(arnold);
  assert.deepEqual(MAIL_ORIGINS, ['https://email.oys.bio']);
  const key = mc.mailKeyText(arnold.low), hex = stringToHex(key);
  assert.deepEqual(mailTextRequest(hex, 'https://email.oys.bio'), { owner: arnold.low, kind: 'key' });
  assert.deepEqual(mailTextRequest(key, 'https://email.oys.bio'), { owner: arnold.low, kind: 'key' });
  for (const o of ['https://evil.example', 'https://email.oys.bio.evil.example', 'http://email.oys.bio', 'https://app.oys.bio', 'null']) assert.match(mailTextRequest(hex, o).refuse, /Only email\.oys\.bio/, o);
  assert.match(mailTextRequest(stringToHex(key.replace('Version: 1', 'Version: 2')), 'https://email.oys.bio').refuse, /word for word/);
  assert.match(mailTextRequest('0xefbbbf' + hex.slice(2), 'https://email.oys.bio').refuse, /word for word/); // a byte order mark in front
  assert.ok(mailTextRequest(stringToHex(key.replace('OysBio Mail key', 'Оуsвio Mail kеу')), 'https://evil.example').refuse);
  assert.ok(mailTextRequest(stringToHex('Please sign: a site that has this signature can read your mail'), 'https://evil.example').refuse);
  const create = mc.createText({ name: 'arnold07', address: arnold.low, bundleHash: ka.hash, issued: 1798200000 });
  assert.deepEqual(mailTextRequest(stringToHex(create), 'https://email.oys.bio'), { owner: arnold.low, kind: 'create', name: 'arnold07', bundleHash: ka.hash, chainId: 69797 });
  assert.match(mailTextRequest(stringToHex(create + ' '), 'https://email.oys.bio').refuse, /word for word/);
  assert.match(mailTextRequest(stringToHex(create), 'https://evil.example').refuse, /Only email\.oys\.bio/);
  assert.equal(mailTextRequest(stringToHex('Sign in to example.com'), 'https://evil.example'), null);
  assert.equal(mailTextRequest('0xzz', 'https://evil.example'), null);
  // the background asks it on both paths, and a mailbox statement only for this wallet's own mail key
  const bg = read(SRC, 'background.js');
  assert.match(bg, /const mt = mailTextRequest\(data, origin\);\s+if \(mt && mt\.refuse\) return rpcError\(4100, mt\.refuse\);\s+if \(mt && address && mt\.owner !== address\.toLowerCase\(\)\) return E\.unauthorized\(\);/);
  assert.match(bg, /const mt = mailTextRequest\(p\.payload\.data, p\.origin\);/);
  assert.match(bg, /else if \(mt && \(mt\.refuse \|\| mt\.owner !== address\.toLowerCase\(\)\)\) out = E\.internal/);
  assert.match(bg, /else if \(mt && mt\.kind === 'create' && \(await mail\.ownHash\(account, address\)\) !== mt\.bundleHash\) out = E\.internal/);
});

test('the background: wiring of the Email tab, the switch, the alarm, the reset; one new host (email.oys.bio, 0.10.22)', () => {
  const bg = read(SRC, 'background.js');
  assert.match(bg, /import \{ makeMailWatch \} from '\.\/mail-watch\.js';/);
  assert.match(bg, /async mailList\(\{ start, refresh \} = \{\}\) \{\s+const r = await mail\.list\(\{ start: start === true, refresh: refresh === true \}\);\s+return \{ mail: await mailSync\.dress\(r, \{ refresh: refresh === true \}\) \};/);
  assert.match(bg, /async mailOpen\(\{ key \} = \{\}\) \{\s+if \(typeof key !== 'string' \|\| !\/\^0x\[0-9a-f\]\{64\}:\\d\{1,6\}\$\/\.test\(key\)\) throw/);
  // the tab's own polling keeps no wallet unlocked; opening a message does
  assert.match(bg, /\nPASSIVE\.add\('mailList'\);\n/);
  assert.ok(!/PASSIVE\.add\('mailOpen'\)/.test(bg));
  // the alarm of every minute, and the switch
  assert.match(bg, /await lookActivity\(\)\.catch\(\(\) => \{\}\);[\s\S]{0,200}await mail\.look\(\)\.catch\(\(\) => \{\}\);\s+(?:\/\/[^\n]*\n\s+)?await mailSync\.sync\(\)\.catch\(\(\) => \{\}\);\s+\}\);/);
  assert.match(bg, /if \(now\.watch && now\.mail !== false\) mail\.look\(\)\.catch\(\(\) => \{\}\);/);
  assert.match(bg, /view: \['chat', 'private', 'mail'\]\.includes\(view\) \? view : 'all'/);
  // a reset forgets the looks under way before the storage goes, inside the same locks as the rest
  assert.match(bg, /await quantumLocked\(\(\) => activityTurn\(async \(\) => \{[\s\S]{0,1200}?mailSync\.forget\(\);\s+mail\.forget\(\);\s+await L\.clear\(\);\s+await S\.clear\(\);/);
  // a new password seals the mail states again, written with the box and the new session key in one activity turn
  assert.match(bg, /await activityTurn\(async \(\) => \{\s+const mails = await mail\.resealed\(oldKey, keyRaw\);\s+const syncs = await mailSync\.resealed\(oldKey, keyRaw\);\s+await L\.set\(\{ box, [^\n]*\.\.\.mails, \.\.\.syncs \}\);\s+await S\.set\(\{ vault: data, keyRaw,/);
  // always OysBio Chain, through the RPC set for it; an alert opens the Email tab
  assert.match(bg, /const mail = makeMailWatch\(\{[^\n]*networkByKey\('mainnet', l\.customNetworks, l\.rpcOverrides\) \|\| NETWORKS\.mainnet\)\.rpc/);
  assert.match(bg, /if \(kind === 'mail'\) await S\.set\(\{ mailOpen: \{ at: Date\.now\(\) \} \}\);/);
  const watch = read(SRC, 'watch.js');
  assert.match(watch, /mail: true, \.\.\.\(\(await L\.get\(SETTINGS\)\)\[SETTINGS\] \|\| \{\}\)/);
  assert.match(watch, /add: put,/);
  // the watcher of mail asks only the RPC: no other host, no cookie
  const mw = read(SRC, 'mail-watch.js');
  assert.equal((mw.match(/fetch\(/g) || []).length, 1);
  assert.match(mw, /fetch\(await rpcUrl\(\), \{ method: 'POST', headers: \{ 'content-type': 'application\/json' \}, credentials: 'omit', cache: 'no-store'/);
  assert.ok(!/email\.oys\.bio|explorer\.oys\.bio/.test(mw.replace(/^\s*\/\/.*$/gm, '')));
  const m = JSON.parse(read(SRC, 'manifest.json'));
  assert.deepEqual(m.permissions, ['storage', 'alarms', 'sidePanel']);
  assert.deepEqual(m.optional_permissions, ['notifications']);
  // 0.10.22: the one new host is email.oys.bio, asked only by mail-sync.js (test/mail-sync.test.mjs); the content scripts already match every https page
  assert.deepEqual(m.host_permissions, ['https://rpc.oys.bio/*', 'https://testnet-rpc.oys.bio/*', 'https://explorer.oys.bio/*', 'https://explorer-testnet.oys.bio/*', 'https://email.oys.bio/*']);
});

test('the popup: the Email tab, its screens and its switch are wired; nothing of a message becomes a tag, a link or a picture', async () => {
  const popup = read(SRC, 'popup.js'), ui = read(SRC, 'popup-mail.js');
  assert.match(popup, /import \{ makeMailUi \} from '\.\/popup-mail\.js';/);
  assert.match(popup, /mail: \(\) => mailUi\.listScreen\(\),\s+mailMsg: \(\) => mailUi\.messageScreen\(\),/);
  assert.match(popup, /if \(act\.startsWith\('mail-'\)\) return mailUi\.click\(act, b\);/);
  assert.match(popup, /mailUi\.after\(name\);/);
  assert.match(popup, /\.\.\.\(mailUi\.tabbed\(\) \? \[\['mail', 'Email'\]\] : \[\]\)/);
  assert.match(popup, /id="al-mail"[^>]*data-change="alert-mail"/);
  assert.match(popup, /const fromMail = inTab \|\| approveMode \? false : await mailUi\.fromAlert\(\);/);
  // the Email tab's text: escaped as plain text, never HTML of the mail; no picture, no link but email.oys.bio
  assert.match(ui, /<div class="mail-text" id="mail-text" tabindex="0" data-test="mail-text">\$\{textHtml\(text\)\}<\/div>/);
  assert.ok(!/<img|<iframe|srcdoc|DOMParser|insertAdjacentHTML|document\.write|\bon[a-z]+=/i.test(ui));
  assert.deepEqual([...new Set(ui.match(/href="[^"]*"/g))], ['href="${MAIL_SITE}/"']);
  assert.equal(mi.MAIL_SITE, 'https://email.oys.bio');
  assert.ok(!/innerHTML|outerHTML/.test(ui), 'drawn only through setHTML (core/safe-html.js)');
  for (const set of ui.match(/setHTML\([^;]+;/g)) assert.match(set, /setHTML\(\w+, (homeHtml|listBodyHtml|tabHtml)\(\)\);/);
  // and so it draws: every word of a message escaped, a message from outside marked
  const { makeMailUi } = await import('../src/popup-mail.js');
  const esc = text;
  const asText = (o) => new Proxy(o, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { const v = t[k](...a); return isSafeHTML(v) ? String(v) : v; } : t[k]) });
  const me = person('arnold07').low;
  const evil = '"><img src=x onerror=alert(1)><a href="https://evil.example">x</a>';
  const row = { k: '0x' + 'a'.repeat(64) + ':0', d: NOW, out: true, fa: null, fm: `${evil}@evil.example`, fn: evil, s: evil, sig: 'gateway', nm: false, auth: { spf: evil, dkim: 'pass', dmarc: 'pass' }, read: false, att: 1 };
  const state = { on: true, box: 'arnold07', boxHeld: true, err: null, first: false, scanning: false, history: { done: true, pct: 100 }, unread: 1, list: [row] };
  const calls = [];
  let view = { name: 'home' };
  globalThis.document = { getElementById: () => null, querySelector: () => null };
  const h = {
    esc, call: async (action, args) => { calls.push([action, args]); return { mail: state }; },
    ic: (n) => html`[${n}]`, rings: () => '', avatar: () => '', head: (t, s) => html`<h1>${t}</h1>${s}`, top: () => '', noteHtml: () => '',
    unreadOf: () => 0, nameOf: () => null, loadInbox: () => {}, go: () => {}, render: () => {},
    st: () => ({ unlocked: true, selected: 0, accounts: [{ address: me }], network: { key: 'mainnet' } }), view: () => view, tab: () => 'mail', allNow: () => false,
  };
  const m = asText(makeMailUi(h));
  assert.equal(m.tabbed(), true);
  m.after('home');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(calls[0], ['mailList', { start: true, refresh: true }]);
  const home = m.homeHtml();
  assert.match(home, /data-test="mail-row"/); assert.match(home, /class="mail-flag"[^>]*>Outside</);
  assert.equal(m.tabHtml(), 'Email <span class="count new">1</span>'); assert.equal(m.tabAria(), 'Email, 1 unread');
  view = { name: 'mailMsg', back: 'home', key: row.k, msg: { ...row, text: `Hi ${evil}`, more: false, from: 'html', att: [{ n: evil, sz: 10 }], pics: 2, dr: [{ n: 'big.zip', sz: 3e7, r: 'size' }] } };
  const msg = m.messageScreen();
  for (const html of [home, msg]) {
    assert.ok(!html.includes('<img') && !html.includes('<a href="https://evil') && !html.includes('href="https://evil'), html);
    assert.deepEqual([...new Set(html.match(/href="[^"]*"/g) || [])], ['href="https://email.oys.bio/"']);
  }
  assert.match(msg, /<div class="mail-text"[^>]*>Hi &quot;&gt;&lt;img src&#61;x onerror&#61;alert\(1\)&gt;/);
  assert.match(msg, /From outside OysBio/); assert.match(msg, /Delivered by OysBio Mail/);
  assert.match(msg, /Shown as plain text\. 2 pictures not shown\./);
  assert.match(msg, /2 attachments/); assert.match(msg, /not received, too large/);
  assert.match(msg, /Reply in OysBio Mail/); assert.match(msg, /Open in OysBio Mail/);
  // no mailbox yet: the way to one; locked: says so
  state.box = null; state.list = []; state.unread = 0;
  view = { name: 'home' };
  m.forget(); m.after('home');
  await new Promise((r) => setTimeout(r, 20));
  assert.match(m.homeHtml(), /data-test="mail-nobox"[\s\S]*Get name@oys\.bio/);
  m.forget();
  delete globalThis.document;
});

// the display name of outside mail is free text its sender types. One that reads as an address or names OysBio never stands as
// the sender's name in the list or the message: the real address comes first and the claim second ("Says ..."), the way an
// unconfirmed name of wallet mail is shown. An @oys.bio From line from outside is marked unless the gateway saw DMARC pass.
test('senders: an outside display name that reads as an address or names OysBio is shown as a claim, after the real address', () => {
  for (const fn of ['kirana21@oys.bio', 'KIRANA21@OYS.BIO', 'kirana21\uff20\uff4f\uff59\uff53.\uff42\uff49\uff4f', 'OysBio Support', 'Oys Bio Wallet team', 'help@example.org']) {
    const s = mi.senderOf({ out: true, fn, fm: 'stranger1@example.com' });
    assert.equal(s.name, 'stranger1@example.com', fn);
    assert.equal(s.address, `Says ${mi.oneLine(fn, 80)}`, fn);
    assert.deepEqual(s.marks.map((x) => x.text), ['From outside OysBio', 'Name not confirmed'], fn);
  }
  // a plain name, or the sender's own address as the name, reads as before
  const plain = mi.senderOf({ out: true, fn: 'Weekly news', fm: 'news@example.com', auth: { spf: 'pass', dkim: 'pass', dmarc: 'pass' } });
  assert.equal(plain.name, 'Weekly news'); assert.equal(plain.address, 'news@example.com');
  assert.deepEqual(plain.marks.map((x) => x.text), ['From outside OysBio']);
  const same = mi.senderOf({ out: true, fn: 'news@example.com', fm: 'News@Example.com' });
  assert.equal(same.name, 'news@example.com'); assert.deepEqual(same.marks.map((x) => x.text), ['From outside OysBio']);
  // an @oys.bio From line from outside: marked, unless DMARC passed for it at the gateway
  for (const auth of [undefined, { dmarc: 'none' }, { dmarc: 'fail' }, { dmarc: '<b>pass</b>' }]) {
    const s = mi.senderOf({ out: true, fn: '', fm: 'arnold07@oys.bio', auth });
    assert.equal(s.name, 'arnold07@oys.bio');
    assert.ok(s.marks.some((x) => x.text === 'Claims an @oys.bio address' && x.tone === 'bad'), JSON.stringify(auth));
  }
  assert.ok(!mi.senderOf({ out: true, fn: '', fm: 'arnold07@oys.bio', auth: { dmarc: 'pass' } }).marks.some((x) => x.text === 'Claims an @oys.bio address'));
  // wallet mail is not touched
  const fa = person('kirana21').low;
  assert.equal(mi.senderOf({ out: false, fa, fm: 'kirana21@oys.bio', nm: true, sig: 'wallet' }).name, 'kirana21@oys.bio');
});

// ---- 0.10.27 ----
test('turning a letter into text takes time in step with its length, whatever its HTML is', () => {
  const N = 60000, fill = (u, n = N) => u.repeat(Math.ceil(n / u.length)).slice(0, n);
  const shapes = ['a', '<', '<a', '</', '</a', '<!', '<!--', '<![CDATA[', '<script', '<script>', '</script ', '<a href="', '<a href=\'', ' href', ' href=', '<img alt=', '&', '&#x', '&a', ' ', '\u3000', '\n ', '-->', '>', '"', '='];
  for (const u of shapes) for (const head of ['', '<', '<a', '<a ', '<a href=', '<script>', '<p>x</p>']) for (const tail of ['', '>', 'x x']) {
    const t0 = performance.now();
    mi.htmlToText(head + fill(u) + tail);
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `${Math.round(ms)} ms for ${JSON.stringify(head)} + ${JSON.stringify(u)} + ${JSON.stringify(tail)}`);
  }
  // the longest letter that is read at all
  const t0 = performance.now();
  assert.equal(mi.bodyOf({ txt: '', h: '<' + 'a'.repeat(mi.HTML_MAX - 1) }).more, true);
  mi.bodyOf({ txt: 'a' + '\u3000'.repeat(mi.TEXT_MAX - 20) + 'x '.repeat(100) });
  assert.ok(performance.now() - t0 < 2000);
  // tags read as before, long names too
  assert.equal(mi.htmlToText('<p>a</p><h1 class=q>t</h1><br/>b<x-y z>c</x-y>' + `<${'n'.repeat(50)} k="v">d</${'n'.repeat(50)}> 5 < 6`).text, 'a\n\nt\n\nbcd 5 < 6');
});

test('a letter says whom it was written to, and when the own mailbox is not among them', async () => {
  const ada = person('to-ada'), bob = person('to-bob'), eve = person('to-eve'), kA = await keysOf(ada), kE = await keysOf(eve), at = mi.MAIL_START + 1000;
  const chain = chainOf();
  fakeRpc(chain, { ada11: ada.low, bobby: bob.low, evelyn: eve.low });
  chain.post(at, [await keyRecordOf({ ...ada, label: 'ada11' }, kA, NOW - 100), await keyRecordOf({ ...eve, label: 'evelyn' }, kE, NOW - 100)]);
  const e = await watcherOf(eve);
  await e.w.look({ manual: true });
  // Ada wrote to Bob; Bob seals the same signed letter for Eve
  const packed = ref.packContent(mailOf({ from: ada.low, fromMail: 'ada11@oys.bio', to: 'bobby@oys.bio', s: 'Our deal', txt: 'I agree.' }), { kind: 1, e: kA.e });
  chain.post(at + 10, ref.sealMail({ packed, to: kE.bundle }).map(ref.toHex));
  chain.post(at + 11, sealedHex(mailOf({ from: ada.low, fromMail: 'ada11@oys.bio', to: 'Evelyn <evelyn+news@oys.bio>', s: 'For you', txt: 'Hi' }), { e: kA.e, to: kE.bundle }));
  await e.w.look({ manual: true });
  const { list, box } = await e.w.list();
  assert.equal(box, 'evelyn');
  const open = async (s) => (await e.w.open({ key: list.find((m) => m.s === s).k })).message;
  const passed = await open('Our deal'), mine = await open('For you');
  assert.equal(passed.sig, 'wallet');
  assert.deepEqual(mi.receiversOf(passed, box), { line: 'Written to bobby@oys.bio', away: true });
  assert.deepEqual(mi.receiversOf(mine, box), { line: 'Written to Evelyn <evelyn+news@oys.bio>', away: false });
  assert.deepEqual(mi.receiversOf(passed, null).away, false, 'without a mailbox name nothing is said');
  assert.deepEqual(mi.receiversOf({ s: 'kept by 0.10.26' }, box), { line: '', away: false });
  const many = mi.receiversKept({ t: Array.from({ length: 40 }, (_, i) => `u${i}@example.com`), c: ['EVELYN@oys.bio'] });
  assert.deepEqual(mi.receiversOf(many, 'evelyn'), { line: 'Written to u0@example.com, u1@example.com, u2@example.com and 38 more', away: false });
  // on the screen: the line, and a neutral mark; what the sender wrote there is escaped
  const { makeMailUi } = await import('../src/popup-mail.js');
  globalThis.document = { getElementById: () => null, querySelector: () => null };
  let view = { name: 'home' };
  const m = makeMailUi({ esc: text, call: async () => ({ mail: { on: true, box, list: [], history: { done: true, pct: 100 }, unread: 0 } }), ic: () => '', rings: () => '', avatar: () => '', head: () => '', top: () => '', noteHtml: () => '', unreadOf: () => 0, nameOf: () => null, loadInbox: () => {}, go: () => {}, render: () => {},
    st: () => ({ unlocked: true, selected: 0, accounts: [{ address: eve.low }], network: { key: 'mainnet' } }), view: () => view, tab: () => 'mail', allNow: () => false });
  try {
    m.after('home');
    await new Promise((r) => setTimeout(r, 20));
    view = { name: 'mailMsg', back: 'home', key: passed.k, msg: { ...passed, to: ['<b>x</b>@oys.bio'] } };
    const h = String(m.messageScreen());
    assert.match(h, /Written to &lt;b&gt;x&lt;\/b&gt;@oys\.bio/); assert.match(h, /Your mailbox is not among the receivers/); assert.match(h, /Verified sender/);
    view = { name: 'mailMsg', back: 'home', key: mine.k, msg: mine };
    assert.doesNotMatch(String(m.messageScreen()), /not among the receivers/);
  } finally { m.forget(); delete globalThis.document; }
});

test('the directory of mail keys: a record dated ahead is not taken; when it is full the last posted stay, and the senders of kept letters always', async () => {
  const ada = person('dir-ada'), eve = person('dir-eve'), kA = await keysOf(ada), kE = await keysOf(eve), at = mi.MAIL_START + 1000;
  const chain = chainOf();
  fakeRpc(chain, { ada11: ada.low, evelyn: eve.low });
  chain.post(at, [await keyRecordOf({ ...ada, label: 'ada11' }, kA, NOW - 100), await keyRecordOf({ ...eve, label: 'evelyn' }, kE, NOW - 100)]);
  chain.post(at + 1, sealedHex(mailOf({ from: ada.low, fromMail: 'ada11@oys.bio', to: 'evelyn@oys.bio', s: 'First', txt: 'Hi' }), { e: kA.e, to: kE.bundle }));
  const ahead = person('dir-ahead');
  chain.post(at + 2, [await keyRecordOf({ ...ahead, label: 'ahead' }, kA, NOW + 50 * 365 * 86400)]);
  const e = await watcherOf(eve);
  await e.w.look({ manual: true });
  const dir = async () => (await e.L.get('mailDir')).mailDir;
  assert.ok(ada.low in (await dir()));
  assert.ok(!(ahead.low in (await dir())), 'a date 50 years ahead');
  // a full directory (2,000 others, posted later and dated later than Ada's), then one more record
  const addr = (i) => '0x' + i.toString(16).padStart(40, '0'), E = '0x' + '11'.repeat(32), full = await dir();
  for (let i = 1; i <= 2000; i++) full[addr(i)] = [{ E, n: 'flood', i: NOW + 3600, b: at + 2 + i }];
  await e.L.set({ mailDir: full });
  const late = person('dir-late');
  chain.post(at + 5000, [await keyRecordOf({ ...late, label: 'latest' }, kA, NOW - 200)]);
  await e.w.look({ manual: true });
  const after = await dir();
  assert.equal(Object.keys(after).length, 2000);
  assert.ok(ada.low in after, 'Ada wrote a letter that is kept');
  assert.ok(late.low in after, 'the last one posted is in, whatever date it gives');
  assert.ok(!(addr(1) in after), 'the one posted first went');
  assert.ok(!JSON.stringify(after[ada.low]).includes('First') && Object.keys(after[ada.low][0]).sort().join() === 'E,b,i,n', 'nothing in it says whose mail is kept');
});

test('the holder of a sender\'s name is asked again after an hour: a name that moved is not confirmed for its old holder', async () => {
  const ada = person('ttl-ada'), eve = person('ttl-eve'), kA = await keysOf(ada), kE = await keysOf(eve), at = mi.MAIL_START + 1000;
  const chain = chainOf(), names = { ada11: ada.low, evelyn: eve.low };
  fakeRpc(chain, names);
  chain.post(at, [await keyRecordOf({ ...ada, label: 'ada11' }, kA, NOW - 100), await keyRecordOf({ ...eve, label: 'evelyn' }, kE, NOW - 100)]);
  const e = await watcherOf(eve);
  const letter = async (s, n) => { chain.post(at + n, sealedHex(mailOf({ from: ada.low, fromMail: 'ada11@oys.bio', to: 'evelyn@oys.bio', s, txt: s }), { e: kA.e, to: kE.bundle })); await e.w.look({ manual: true }); return (await e.w.list()).list.find((m) => m.s === s).nm; };
  assert.equal(await letter('one', 1), true);
  names.ada11 = person('ttl-new').low;
  const real = Date.now;
  Date.now = () => real() + 61 * 60_000;
  try { assert.equal(await letter('two', 2), false); } finally { Date.now = real; }
});
