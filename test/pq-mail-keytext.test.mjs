// OysBio Mail for an address with hybrid signatures (docs/hybrid-pq-accounts.md section 8.12; continuous audit 25 Dec 2026, S-1,
// the same finding as T-2: a second, separately written check of that fix, through the background with an enrolled address).
// An enrolled address signs nothing off chain for a site (8.9), except fixed key texts. The two texts of email.oys.bio are such texts:
//   - the mail key text (its signature is the seed of the mail keys), word for word, for the address itself;
//   - the mailbox statement, only when the mail key it names is this wallet's own (checked again when the user approves).
// Everything else from email.oys.bio, and these texts from any other site or for another address, stay refused.
//   node --test test/pq-mail-keytext.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, toHex, getAddress, stringToHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { load, ui, page, L, S, toTabs, chain, RPC, server } from './fake-chrome.mjs';
import { PQ_NETWORKS } from '../src/core/pq-account.js';
import { pqKey, ecdsaKey, addressOf } from '../src/core/pqtx.js';
import { chatKeyText, chatTextRequest } from '../src/core/chat-guard.js';
import { historyTextRequest } from '../src/core/private-guard.js';
import { mailTextRequest, MAIL_ORIGINS } from '../src/core/mail-guard.js';
import { mailKeyText, createText, keysFrom } from '../src/core/mail-crypto.js';
import { siteKeyTextOnly } from '../src/core/own-keys.js';
import { stateText } from '../src/core/mail-sync.js';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });

const PHRASE = 'test test test test test test test test test test test junk';
const G = PQ_NETWORKS.testnet.genesis;
const PRIV = ecdsaKey(PHRASE, 0);
const ME = addressOf(PRIV);
const me = ME.toLowerCase();
const OTHER = '0x00000000000000000000000000000000000000aa';
const MAIL = 'https://email.oys.bio';
const K1 = pqKey(PHRASE, 69798, G, 0, 1);
const REF = privateKeyToAccount(toHex(PRIV)); // a plain personal_sign of the page's bytes, as for every account that did not enrol
const refSig = (text) => REF.signMessage({ message: { raw: stringToHex(text) } });
const ISSUED = 1798200000;
const OWN_HASH = keysFrom(await refSig(mailKeyText(me)), me).hash; // the mail key of this wallet (mail-watch.js ownHash)
const FOREIGN_HASH = '0x' + 'cd'.repeat(32);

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
await load('background.js', 'bg-pq-mail.mjs');
await ui('create', { password: 'a-long-password-1', mnemonic: PHRASE });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
await ui('setNetwork', { key: 'testnet' });
const pend = async () => Object.entries((await S.get('pending')).pending || {});
const answers = (id) => toTabs.filter((x) => x.m.id === id && x.m.type === 'oys-rpc-result').map((x) => x.m);
const clean = async () => { for (const [id] of await pend()) await ui('resolve', { id, approve: false }); chain.sent.length = 0; toTabs.length = 0; };
for (const origin of [MAIL, 'https://app.oys.bio']) {
  await page(`c-${origin}`, 'eth_requestAccounts', [], { origin });
  await ui('resolve', { id: (await pend())[0][0], approve: true });
}
const reads = (text, origin) => [historyTextRequest(stringToHex(text), origin), chatTextRequest(stringToHex(text), origin), ME, mailTextRequest(stringToHex(text), origin)];

// ---- the decision ----
test('siteKeyTextOnly: the mail key text and the mailbox statement of the address itself, from email.oys.bio, pass', () => {
  assert.deepEqual(MAIL_ORIGINS, [MAIL]);
  assert.equal(siteKeyTextOnly(...reads(mailKeyText(me), MAIL)), true, 'the mail key text');
  assert.equal(siteKeyTextOnly(...reads(createText({ name: 'arnold07', address: me, bundleHash: OWN_HASH, issued: ISSUED }), MAIL)), true, 'the mailbox statement (its key is checked when the user approves)');
  assert.equal(siteKeyTextOnly(...reads(mailKeyText(me), 'https://app.oys.bio')), false, 'email.oys.bio only');
  assert.equal(siteKeyTextOnly(...reads(mailKeyText(OTHER), MAIL)), false, 'the text of another address');
  assert.equal(siteKeyTextOnly(...reads(mailKeyText(me) + ' ', MAIL)), false, 'not word for word');
  assert.equal(siteKeyTextOnly(...reads('hello', MAIL)), false);
  assert.equal(siteKeyTextOnly(...reads(chatKeyText(ME), MAIL)), false, 'the chat text is not for email.oys.bio');
  assert.equal(siteKeyTextOnly(null, null, ME, { owner: me, kind: 'other' }), false, 'only the two kinds');
  assert.equal(siteKeyTextOnly(null, null, ME, { refuse: 'x', owner: me, kind: 'key' }), false);
  assert.equal(siteKeyTextOnly(null, { owner: me }, ME, { owner: me, kind: 'key' }), false, 'never two readings at once');
  assert.equal(siteKeyTextOnly(null, null, 'nope', { owner: me, kind: 'key' }), false);
  // the calls of before (three arguments) answer as they did
  assert.equal(siteKeyTextOnly(null, { owner: me }, ME), true);
  assert.equal(siteKeyTextOnly({ owner: me }, null, ME), true);
  assert.equal(siteKeyTextOnly(null, null, ME), false);
});

// ---- the background, address enrolled ----
test('enrolled: email.oys.bio gets the mail key text signed after the usual question, and the mail keys are those of before', async () => {
  await clean();
  await page('m-key', 'personal_sign', [stringToHex(mailKeyText(me)), ME], { origin: MAIL });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['sign']);
  await ui('resolve', { id: list[0][0], approve: true });
  const [a] = answers('m-key');
  assert.equal(a.result, await refSig(mailKeyText(me)), JSON.stringify(a.error));
  assert.equal(keysFrom(a.result, me).hash, OWN_HASH);
  assert.equal(chain.sent.length, 0, 'no transaction');
});

test('enrolled: the mailbox statement for this wallet\'s own mail key is signed; one for another key is not', async () => {
  await clean();
  const own = createText({ name: 'arnold07', address: me, bundleHash: OWN_HASH, issued: ISSUED });
  await page('m-create', 'personal_sign', [stringToHex(own), ME], { origin: MAIL });
  let list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['sign']);
  await ui('resolve', { id: list[0][0], approve: true });
  const [a] = answers('m-create');
  assert.equal(a.result, await refSig(own), JSON.stringify(a.error));

  await clean();
  const foreign = createText({ name: 'arnold07', address: me, bundleHash: FOREIGN_HASH, issued: ISSUED });
  await page('m-foreign', 'personal_sign', [stringToHex(foreign), ME], { origin: MAIL });
  list = await pend();
  assert.equal(list.length, 1);
  await ui('resolve', { id: list[0][0], approve: true });
  const [b] = answers('m-foreign');
  assert.equal(b.result, undefined);
  assert.match(b.error.message, /not this account's own/);
  assert.equal(chain.sent.length, 0);
});

test('enrolled: any other text from email.oys.bio, and the mail texts elsewhere or for another address, stay refused', async () => {
  await clean();
  await page('m-hello', 'personal_sign', [stringToHex('hello'), ME], { origin: MAIL });
  await page('m-signin', 'personal_sign', [stringToHex('email.oys.bio wants you to sign in'), ME], { origin: MAIL });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['pqRefused', 'pqRefused']);
  for (const [id] of list) await ui('resolve', { id, approve: true }); // a forged "approve" signs nothing
  for (const id of ['m-hello', 'm-signin']) {
    const [a] = answers(id);
    assert.equal(a.error.code, 4100, id);
    assert.equal(a.result, undefined, id);
  }
  const app = await page('m-app', 'personal_sign', [stringToHex(mailKeyText(me)), ME], { origin: 'https://app.oys.bio' });
  const oth = await page('m-other', 'personal_sign', [stringToHex(mailKeyText(OTHER)), ME], { origin: MAIL });
  assert.equal((await pend()).length, 0);
  assert.equal(app.error.code, 4100, JSON.stringify(app));
  assert.ok(oth.error, JSON.stringify(oth));
  assert.equal(chain.sent.length, 0);
});

// ---- audit AJ-1 (26 Dec 2026): the state text of the Email tab (core/mail-sync.js stateText) ----
// The wallet signs it by itself for the sync with email.oys.bio; the server takes any good signature of it. Signed for a site, it would
// give that site the chain keys of all the account's mail (query) or move up to 500 letters to Trash (update). No site may ask for it,
// email.oys.bio included, word for word or a lookalike, and on every account (enrolled or not).
const STATE_TS = 1798200000, STATE_NONCE = 'ab'.repeat(16), STATE_ID = `0x${'12'.repeat(32)}:3`;
test('AJ-1: the OysBio Mail state text is refused for every site, email.oys.bio included, word for word or a lookalike', () => {
  const query = stateText({ address: me, ts: STATE_TS, nonce: STATE_NONCE, kind: 'query' });
  const texts = [
    query,
    stateText({ address: me, ts: STATE_TS, nonce: STATE_NONCE, kind: 'update', action: 'trash', ids: [STATE_ID] }),
    stateText({ address: OTHER, ts: STATE_TS, nonce: STATE_NONCE, kind: 'query' }),
    query.replace('OysBio Mail state', 'OysBio  Mail\u00a0STATE'),
    query.replace('OysBio', 'OysBi\u043e'), // a Cyrillic o
    `Hello\n${query}`,
  ];
  for (const origin of [MAIL, 'https://app.oys.bio', 'https://shop.example']) {
    for (const t of texts) {
      for (const data of [stringToHex(t), t]) {
        const r = mailTextRequest(data, origin);
        assert.ok(r && r.refuse, `${origin}: ${JSON.stringify(t.slice(0, 40))}`);
        assert.match(r.refuse, /signs the OysBio Mail state text by itself/);
        assert.equal(r.owner, undefined);
      }
      assert.equal(siteKeyTextOnly(...reads(t, origin)), false);
    }
  }
  // the two texts a site may ask for read as before
  assert.deepEqual(mailTextRequest(stringToHex(mailKeyText(me)), MAIL), { owner: me, kind: 'key' });
  assert.equal(mailTextRequest(stringToHex('hello'), MAIL), null);
  assert.equal(mailTextRequest(stringToHex('OysBio Mail statement of account'), MAIL).refuse.length > 0, true, 'a lookalike start is refused too');
});

test('AJ-1: through the background, no site gets the state text signed, also on an account that did not enrol', async () => {
  await clean();
  await ui('addAccount', {});
  for (const origin of [MAIL, 'https://shop.example']) {
    await clean();
    await page(`aj-c-${origin}`, 'eth_requestAccounts', [], { origin });
    for (const [id, p] of await pend()) if (p.kind === 'connect') await ui('resolve', { id, approve: true });
    const [a1] = (await page(`aj-a-${origin}`, 'eth_accounts', [], { origin })).result || [];
    assert.ok(a1 && a1.toLowerCase() !== me, 'the second account is selected and connected');
    const who = a1.toLowerCase();
    // the account did not enrol: a plain text gets the usual question, so a refusal below comes from the state text alone
    await page(`aj-h-${origin}`, 'personal_sign', [stringToHex('hello'), a1], { origin });
    assert.deepEqual((await pend()).map(([, p]) => p.kind), ['sign'], origin);
    await clean();
    for (const [n, text] of [
      ['query', stateText({ address: who, ts: Math.floor(Date.now() / 1000), nonce: 'cd'.repeat(16), kind: 'query' })],
      ['update', stateText({ address: who, ts: Math.floor(Date.now() / 1000), nonce: 'ef'.repeat(16), kind: 'update', action: 'trash', ids: [STATE_ID] })],
    ]) {
      const r = await page(`aj-s-${n}-${origin}`, 'personal_sign', [stringToHex(text), a1], { origin });
      assert.equal((await pend()).length, 0, `${origin} ${n}: no question is shown`);
      assert.equal(r.error && r.error.code, 4100, JSON.stringify(r));
      assert.match(r.error.message, /signs the OysBio Mail state text by itself/);
      assert.equal(r.result, undefined);
    }
  }
  assert.equal(chain.sent.length, 0);
});
