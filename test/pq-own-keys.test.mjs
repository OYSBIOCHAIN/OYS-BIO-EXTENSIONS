// Chat and private keys for an address with hybrid signatures (docs/hybrid-pq-accounts.md section 8.12). In every build since
// 0.10.15, behind the runtime gate (the chain id, the pinned genesis block and oys_pqAccount.active).
//   - the wallet's own Chat and Private pages get the seed signature of the fixed text, made by the wallet over the text
//     it writes itself, identical to the one-signature method (same keys for old messages and notes);
//   - sites get from an enrolled address only those fixed key texts, word for word, for itself, from their own origins.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, toHex, getAddress, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import { NETWORKS as PRIVATE_NETS } from '../src/core/private-tx-core.js';
import { load, ui, page, L, S, toTabs, chain, RPC, server } from './fake-chrome.mjs';
import { PQ_NETWORKS } from '../src/core/pq-account.js';
import { pqKey, ecdsaKey, addressOf } from '../src/core/pqtx.js';
import { chatKeyText, chatTextRequest, CHAT_ORIGINS } from '../src/core/chat-guard.js';
import { historyTextRequest, shieldedKeyText, claimBackText, PRIVATE_ORIGIN } from '../src/core/private-guard.js';
import { historyKeyText } from '../src/core/private-tx-core.js';
import { ownPrivateText, ownChatText, ownSeed, siteKeyTextOnly } from '../src/core/own-keys.js';
import { mailKeyText, createText, keysFrom as mailKeysFrom } from '../src/core/mail-crypto.js';
import { mailTextRequest } from '../src/core/mail-guard.js';
import { keysFrom as chatKeysFrom, keyText as pageChatText } from '../src/private/app/lib/chat-crypto.js';
import { keysFrom as shieldedKeysFrom, keyText as pageShieldedText } from '../src/private/app/lib/shielded-core.js';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });

const PHRASE = 'test test test test test test test test test test test junk';
const G = PQ_NETWORKS.testnet.genesis;
const PRIV = ecdsaKey(PHRASE, 0);
const ME = addressOf(PRIV);
const me = ME.toLowerCase();
const OTHER = '0x00000000000000000000000000000000000000aa';
const K1 = pqKey(PHRASE, 69798, G, 0, 1);
const REF = privateKeyToAccount(toHex(PRIV)); // the one-signature method: a plain personal_sign of the page's bytes
const refSig = (text) => REF.signMessage({ message: { raw: stringToHex(text) } });
const show = (v) => JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? toHex(x) : x));

// ---- a Testnet node on which ME is enrolled from the start ----
const enrolled = new Set([getAddress(ME)]);
chain.answer = (m) => {
  if (m.method === 'eth_chainId') return '0x110a6';
  if (m.method === 'eth_getBlockByNumber' && m.params[0] === '0x0') return { number: '0x0', hash: G };
  if (m.method === 'oys_pqAccount') {
    const a = getAddress(m.params[0]);
    const base = { address: a, active: true, forkBlock: '0x64', enrolOpen: true, enrolCloseBlock: null, blockNumber: '0x200' };
    return enrolled.has(a) ? { ...base, enrolled: true, keyHash: keccak256(K1.publicKey), sinceBlock: '0x7b', publicKey: toHex(K1.publicKey) } : { ...base, enrolled: false, keyHash: null, sinceBlock: null, publicKey: '0x' };
  }
  return undefined;
};
await load('background.js', 'bg-pq-own.mjs');
await ui('create', { password: 'a-long-password-1', mnemonic: PHRASE });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
await ui('setNetwork', { key: 'testnet' });
const pend = async () => Object.entries((await S.get('pending')).pending || {});
const answers = (id) => toTabs.filter((x) => x.m.id === id && x.m.type === 'oys-rpc-result').map((x) => x.m);
const clean = async () => { for (const [id] of await pend()) await ui('resolve', { id, approve: false }); chain.sent.length = 0; toTabs.length = 0; };
for (const origin of ['https://app.oys.bio', 'https://explorer-testnet.oys.bio', 'https://shop.example']) {
  await page(`c-${origin}`, 'eth_requestAccounts', [], { origin });
  await ui('resolve', { id: (await pend())[0][0], approve: true });
}

// ---- the module ----
test('the wallet writes the same texts as the pages, byte for byte', () => {
  assert.equal(ownChatText(ME), pageChatText(ME));
  assert.equal(ownChatText(ME), chatKeyText(ME));
  for (const n of [1, 2]) {
    const t = shieldedKeyText(ME, 69798, n);
    assert.equal(t, pageShieldedText(ME, 69798, n));
    assert.equal(ownPrivateText(historyTextRequest(stringToHex(t), PRIVATE_ORIGIN)), t);
    const hv1 = historyKeyText(ME, 69798, n);
    assert.equal(ownPrivateText(historyTextRequest(stringToHex(hv1), PRIVATE_ORIGIN)), hv1);
  }
  const until = Math.floor(Date.now() / 1000) + 600;
  assert.equal(ownPrivateText(historyTextRequest(stringToHex(claimBackText(until)), PRIVATE_ORIGIN)), claimBackText(until));
  assert.throws(() => ownPrivateText(null), /Nothing was signed/);
  assert.throws(() => ownPrivateText({ refuse: 'x' }), /Nothing was signed/);
});

test('the seed the wallet makes itself is the signature of the one-signature method, so the keys are the same', async () => {
  const chatSig = await ownSeed(REF, ownChatText(ME));
  assert.equal(chatSig, await refSig(pageChatText(ME)));
  assert.equal(show(chatKeysFrom(chatSig, ME)), show(chatKeysFrom(await refSig(pageChatText(ME)), ME)));
  const shText = shieldedKeyText(ME, 69798, 1);
  const shSig = await ownSeed(REF, ownPrivateText(historyTextRequest(stringToHex(shText), PRIVATE_ORIGIN)));
  assert.equal(shSig, await refSig(shText));
  assert.equal(show(shieldedKeysFrom({ owner: me, chainId: 69798, number: 1, signature: shSig })), show(shieldedKeysFrom({ owner: me, chainId: 69798, number: 1, signature: await refSig(shText) })));
});

test('sites: only the fixed key texts for the address itself, from their own origins, pass', () => {
  const chatHex = stringToHex(chatKeyText(ME));
  const shHex = stringToHex(shieldedKeyText(ME, 69798, 1));
  const hv1Hex = stringToHex(historyKeyText(ME, 69798, 1));
  const claimHex = stringToHex(claimBackText(Math.floor(Date.now() / 1000) + 600));
  const both = (hex, origin) => siteKeyTextOnly(historyTextRequest(hex, origin), chatTextRequest(hex, origin), ME);
  for (const o of CHAT_ORIGINS) assert.equal(both(chatHex, o), true, o);
  assert.equal(both(shHex, PRIVATE_ORIGIN), true);
  assert.equal(both(hv1Hex, PRIVATE_ORIGIN), true);
  assert.equal(both(shHex, 'https://explorer.oys.bio'), false, 'the private texts: app.oys.bio only');
  assert.equal(both(chatHex, 'https://shop.example'), false);
  assert.equal(both(claimHex, PRIVATE_ORIGIN), false, 'a claim is an order, not a key text');
  assert.equal(both(stringToHex('hello'), PRIVATE_ORIGIN), false);
  assert.equal(both(stringToHex(chatKeyText(OTHER)), PRIVATE_ORIGIN), false, 'the text of another address');
  assert.equal(both(stringToHex(chatKeyText(ME) + ' '), PRIVATE_ORIGIN), false, 'not word for word');
  assert.equal(both(stringToHex(chatKeyText(ME).replace('OysBio', 'OysBiо')), PRIVATE_ORIGIN), false, 'a look-alike letter');
  // review 24 Dec 2026 (NEW-3): the decoder drops a leading byte order mark; the bytes must still be the text
  for (const pre of ['efbbbf', 'efbbbfefbbbf']) {
    assert.equal(both('0x' + pre + chatHex.slice(2), 'https://app.oys.bio'), false, 'a byte order mark before the chat text');
    assert.ok(chatTextRequest('0x' + pre + chatHex.slice(2), 'https://app.oys.bio').refuse);
    assert.equal(both('0x' + pre + shHex.slice(2), PRIVATE_ORIGIN), false, 'a byte order mark before the private text');
  }
  assert.deepEqual(chatTextRequest(chatHex.toUpperCase().replace('0X', '0x'), 'https://app.oys.bio'), { owner: me }, 'hex digits in capitals are the same bytes');
  assert.equal(siteKeyTextOnly({ owner: me }, { owner: me }, ME), false, 'never both at once');
  assert.equal(siteKeyTextOnly(null, null, ME), false);
  assert.equal(siteKeyTextOnly(null, { owner: me }, 'nope'), false);
});

// audit T-2 (25 Dec 2026): OysBio Mail for an enrolled address. The mail key text is a seed like the chat text; the mailbox statement is
// checked off chain only and background.js signs it only for the wallet's own mail key. email.oys.bio gets both, for the address itself.
test('sites: the texts of OysBio Mail, from email.oys.bio, for the address itself, pass as key texts', () => {
  const keyHex = stringToHex(mailKeyText(me));
  const createHex = stringToHex(createText({ name: 'arnold07', address: me, bundleHash: '0x' + '11'.repeat(32), issued: 1798000000, chainId: 69797 }));
  const mailOnly = (hex, origin, who = ME) => siteKeyTextOnly(historyTextRequest(hex, origin), chatTextRequest(hex, origin), who, mailTextRequest(hex, origin));
  assert.equal(mailOnly(keyHex, 'https://email.oys.bio'), true, 'the mail key text');
  assert.equal(mailOnly(createHex, 'https://email.oys.bio'), true, 'the mailbox statement');
  assert.equal(mailOnly(keyHex, 'https://app.oys.bio'), false, 'email.oys.bio only');
  assert.equal(mailOnly(keyHex, 'https://shop.example'), false);
  assert.equal(mailOnly(stringToHex(mailKeyText(OTHER)), 'https://email.oys.bio'), false, 'the text of another address');
  assert.equal(mailOnly(stringToHex(mailKeyText(me) + ' '), 'https://email.oys.bio'), false, 'not word for word');
  assert.equal(mailOnly('0xefbbbf' + keyHex.slice(2), 'https://email.oys.bio'), false, 'a byte order mark before the text');
  assert.equal(siteKeyTextOnly(null, { owner: me }, ME, { owner: me, kind: 'key' }), false, 'never two at once');
  assert.equal(siteKeyTextOnly(null, null, ME, { owner: me, kind: 'other' }), false, 'only the two kinds of mail-guard.js');
  assert.equal(siteKeyTextOnly(null, null, ME, { refuse: 'no' }), false);
});

// ---- the background, address enrolled ----
test('enrolled: the wallet\'s own Chat page gets the chat seed; the keys are those of before the enrolment', async () => {
  await clean();
  const r = await ui('ctText', { network: 'testnet', owner: ME, data: stringToHex(chatKeyText(ME)) });
  assert.equal(r.signature, await refSig(chatKeyText(ME)));
  assert.equal(chatKeysFrom(r.signature, ME).bundleHex, chatKeysFrom(await refSig(chatKeyText(ME)), ME).bundleHex);
  const no = await ui('ctText', { network: 'testnet', owner: ME, data: stringToHex('hello') });
  assert.match(no.error, /not the text that opens OysBio Chat/);
  const other = await ui('ctText', { network: 'testnet', owner: ME, data: stringToHex(chatKeyText(OTHER)) });
  assert.ok(other.error);
  assert.equal(chain.sent.length, 0);
});

test('enrolled: the wallet\'s own Private page gets the seed of the private balance; nothing else', async () => {
  await clean();
  const t = shieldedKeyText(ME, 69798, 1);
  const r = await ui('pvText', { network: 'testnet', owner: ME, data: stringToHex(t) });
  assert.equal(r.signature, await refSig(t));
  const no = await ui('pvText', { network: 'testnet', owner: ME, data: stringToHex('hello') });
  assert.ok(no.error);
  const wrongNet = await ui('pvText', { network: 'testnet', owner: ME, data: stringToHex(shieldedKeyText(ME, 69797, 1)) });
  assert.ok(wrongNet.error);
});

test('enrolled: app.oys.bio and the explorer get the fixed key texts signed after the usual question', async () => {
  for (const [id, origin, text] of [
    ['k-chat-app', 'https://app.oys.bio', chatKeyText(ME)],
    ['k-chat-exp', 'https://explorer-testnet.oys.bio', chatKeyText(ME)],
    ['k-shielded', 'https://app.oys.bio', shieldedKeyText(ME, 69798, 1)],
  ]) {
    await clean();
    await page(id, 'personal_sign', [stringToHex(text), ME], { origin });
    const list = await pend();
    assert.deepEqual(list.map(([, p]) => p.kind), ['sign'], id);
    await ui('resolve', { id: list[0][0], approve: true });
    const [a] = answers(id);
    assert.equal(a.result, await refSig(text), `${id}: ${JSON.stringify(a.error)}`);
  }
});

test('enrolled: every other text from those sites, a claim, and typed data stay refused', async () => {
  await clean();
  const until = Math.floor(Date.now() / 1000) + 600;
  await page('o-hello', 'personal_sign', [stringToHex('hello'), ME], { origin: 'https://app.oys.bio' });
  await page('o-claim', 'personal_sign', [stringToHex(claimBackText(until)), ME], { origin: 'https://app.oys.bio' });
  await page('o-signin', 'personal_sign', [stringToHex('explorer-testnet.oys.bio wants you to sign in'), ME], { origin: 'https://explorer-testnet.oys.bio' });
  const typed = { types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }], Login: [{ name: 'who', type: 'address' }] }, domain: { name: 'x', chainId: 69798 }, primaryType: 'Login', message: { who: ME } };
  await page('o-typed', 'eth_signTypedData_v4', [ME, JSON.stringify(typed)], { origin: 'https://app.oys.bio' });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['pqRefused', 'pqRefused', 'pqRefused', 'pqRefused']);
  for (const [id] of list) await ui('resolve', { id, approve: true }); // a forged "approve" signs nothing
  for (const id of ['o-hello', 'o-claim', 'o-signin', 'o-typed']) {
    const [a] = answers(id);
    assert.equal(a.error.code, 4100, id);
    assert.equal(a.result, undefined, id);
  }
  // the chat text from another site, and the text of another address, never reach a question
  const shop = await page('o-shop', 'personal_sign', [stringToHex(chatKeyText(ME)), ME], { origin: 'https://shop.example' });
  const oth = await page('o-other', 'personal_sign', [stringToHex(chatKeyText(OTHER)), ME], { origin: 'https://app.oys.bio' });
  assert.equal((await pend()).length, 0);
  assert.equal(shop.error.code, 4100, JSON.stringify(shop));
  assert.ok(oth.error, JSON.stringify(oth));
  assert.equal(chain.sent.length, 0);
});

// audit T-2 (25 Dec 2026): before the fix an enrolled address got 'pqRefused' for both texts, so it could not create or open its mailbox
test('enrolled: email.oys.bio gets the mail key text and a mailbox statement for its own mail key signed after the usual question', async () => {
  await clean();
  await page('c-email', 'eth_requestAccounts', [], { origin: 'https://email.oys.bio' });
  await ui('resolve', { id: (await pend())[0][0], approve: true });
  const own = mailKeysFrom(await REF.signMessage({ message: mailKeyText(me) }), me).hash;
  const issued = Math.floor(Date.now() / 1000);
  const good = createText({ name: 'arnold07', address: me, bundleHash: own, issued, chainId: 69797 });
  for (const [id, text] of [['m-key', mailKeyText(me)], ['m-create', good]]) {
    await clean();
    await page(id, 'personal_sign', [stringToHex(text), ME], { origin: 'https://email.oys.bio' });
    const list = await pend();
    assert.deepEqual(list.map(([, p]) => p.kind), ['sign'], id);
    await ui('resolve', { id: list[0][0], approve: true });
    const [a] = answers(id);
    assert.equal(a.result, await refSig(text), `${id}: ${JSON.stringify(a.error)}`);
  }
  // a statement that names a mail key that is not this wallet's own is still refused when it is approved
  await clean();
  const bad = createText({ name: 'arnold07', address: me, bundleHash: '0x' + 'ab'.repeat(32), issued, chainId: 69797 });
  await page('m-bad', 'personal_sign', [stringToHex(bad), ME], { origin: 'https://email.oys.bio' });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['sign']);
  await ui('resolve', { id: list[0][0], approve: true });
  const [a] = answers('m-bad');
  assert.ok(a.error, JSON.stringify(a));
  assert.equal(a.result, undefined);
  // any other text from email.oys.bio stays refused for an enrolled address
  await clean();
  await page('m-hello', 'personal_sign', [stringToHex('hello'), ME], { origin: 'https://email.oys.bio' });
  assert.deepEqual((await pend()).map(([, p]) => p.kind), ['pqRefused']);
  await clean();
  assert.equal(chain.sent.length, 0);
});

test('enrolled: the wallet\'s own Private page still registers the private address (PrivateAddress, ECDSA), so payments keep arriving', async () => {
  await clean();
  const w = (b) => '0x' + b.repeat(32);
  const typed = { types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], PrivateAddress: [{ name: 'action', type: 'string' }, { name: 'owner', type: 'address' }, { name: 'payKey', type: 'bytes32' }, { name: 'viewKey', type: 'bytes32' }, { name: 'fromKey', type: 'bytes32' }, { name: 'number', type: 'uint32' }, { name: 'time', type: 'uint64' }] },
    primaryType: 'PrivateAddress', domain: { name: 'OysBio Private Transactions', version: '2', chainId: 69798, verifyingContract: PRIVATE_NETS[69798].vault },
    message: { action: 'Let others pay this wallet privately. This pays nothing and opens nothing.', owner: getAddress(ME), payKey: w('11'), viewKey: w('22'), fromKey: w('33'), number: '1', time: '1798000000' } };
  const q = await ui('pvOrder', { network: 'testnet', owner: ME, typed: JSON.stringify(typed) });
  assert.equal(q.kind, 'address', q.error);
  const r = await ui('pvOrder', { network: 'testnet', owner: ME, typed: JSON.stringify(typed), sign: true });
  assert.ok(r.signature, r.error);
  const { EIP712Domain, ...types } = typed.types;
  assert.equal(await recoverTypedDataAddress({ domain: typed.domain, types, primaryType: typed.primaryType, message: typed.message, signature: r.signature }), getAddress(ME));
  // still only its own address: another owner is refused
  const other = { ...typed, message: { ...typed.message, owner: getAddress(OTHER) } };
  assert.ok((await ui('pvOrder', { network: 'testnet', owner: ME, typed: JSON.stringify(other), sign: true })).error);
  assert.equal(chain.sent.length, 0);
});

test('not enrolled: nothing changes (the key texts and other texts go to the usual question)', async () => {
  await clean();
  enrolled.clear();
  await ui('addAccount', {});
  const s = await ui('state');
  const two = s.accounts[1].address;
  for (const origin of ['https://app.oys.bio']) {
    await page(`c2-${origin}`, 'eth_requestAccounts', [], { origin });
    const p = (await pend()).find(([, x]) => x.kind === 'connect');
    if (p) await ui('resolve', { id: p[0], approve: true });
  }
  await clean();
  await page('n-hello', 'personal_sign', [stringToHex('hello'), two], { origin: 'https://app.oys.bio' });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['sign']);
});

// review 24 Dec 2026 (NEW-4): a failed read ('header not found') is not 'a node without the method': it is not kept as
// 'not enrolled', so the next request reads again and an enrolled address is refused
test('a failed read of oys_pqAccount is not kept as an answer', async () => {
  await clean();
  await ui('addAccount', {});
  const s = await ui('state');
  const three = getAddress(s.accounts[2].address);
  await ui('select', { index: 2 });
  const p = (await pend()).find(([, x]) => x.kind === 'connect');
  if (p) await ui('resolve', { id: p[0], approve: false });
  await page('c3', 'eth_requestAccounts', [], { origin: 'https://app.oys.bio' });
  const c = (await pend()).find(([, x]) => x.kind === 'connect');
  if (c) await ui('resolve', { id: c[0], approve: true });
  await clean();
  const prev = chain.answer;
  let failed = 0;
  chain.answer = (m) => (m.method === 'oys_pqAccount' && getAddress(m.params[0]) === three && failed++ === 0 ? { error: { code: -32000, message: 'header not found' } } : prev(m));
  try {
    await page('f-1', 'personal_sign', [stringToHex('hello'), three], { origin: 'https://app.oys.bio' });
    assert.equal(failed, 1, 'the node was asked');
    await clean();
    enrolled.add(three);
    await page('f-2', 'personal_sign', [stringToHex('hello'), three], { origin: 'https://app.oys.bio' });
    assert.deepEqual((await pend()).map(([, x]) => x.kind), ['pqRefused']);
  } finally { chain.answer = prev; enrolled.delete(three); await clean(); }
});

test('every build carries the hybrid code (background and popup); no build flag is left', async () => {
  const { build } = await import('esbuild');
  const src = new URL('../src/', import.meta.url);
  const LAB = /oys_pqAccount|oysbio-pqtx-v1|pqInfo|pqRefused|pqSafe|pqHybrid|Hybrid signatures|ML-DSA/;
  const out = await build({ bundle: true, minify: true, write: false, target: 'chrome111', format: 'esm', logLevel: 'error', define: { __OYS_SOON__: 'false' }, entryPoints: [new URL('background.js', src).pathname, new URL('popup.js', src).pathname], outdir: '/nowhere' });
  assert.equal(out.outputFiles.length, 2);
  for (const f of out.outputFiles) assert.match(f.text, LAB, `${f.path}: the gated code is in the build`);
});
