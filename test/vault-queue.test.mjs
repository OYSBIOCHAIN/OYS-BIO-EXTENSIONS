// Two windows of the wallet that change the vault at the same moment: every account, key, phrase and name is still there afterwards,
// in the open wallet and in the sealed box.
//   node --test test/vault-queue.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { load, ui, L, S, server } from './fake-chrome.mjs';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
await load('background.js', 'vault-queue-bg.mjs');
const PW = ['a-long-password-1', 'a-long-password-2'];
let pw;
const state = () => ui('state');
const reopen = async () => { await ui('lock'); assert.equal((await ui('unlock', { password: pw })).error, undefined); return state(); };

test('two windows create a wallet at the same moment: one is made, the other is told so', async () => {
  const r = await Promise.all(PW.map((password) => ui('create', { password })));
  const good = r.findIndex((x) => !x.error);
  for (const p of PW) if (!(await ui('reveal', { password: p })).error) pw = p; // the tests below go on with the box that is there
  assert.equal(r.filter((x) => !x.error).length, 1, JSON.stringify(r.map((x) => x.error || 'made')));
  assert.match(r[1 - good].error, /already exists/);
  assert.equal((await ui('reveal', { password: PW[good] })).mnemonic, r[good].mnemonic, 'the words that were shown are the words of the box');
});

test('accounts, keys, a phrase and names of windows that work at the same moment are all kept', async () => {
  const keys = [generatePrivateKey(), generatePrivateKey()];
  const r = await Promise.all([ui('addAccount'), ui('importKey', { key: keys[0], name: 'Key A' }), ui('importKey', { key: keys[1] }), ui('addWallet', { name: 'Second' }),
    ui('renameAccount', { index: 0, name: 'Main' }), ui('renameWallet', { id: 0, name: 'Home' }), ui('addAccount')]);
  assert.deepEqual(r.filter((x) => x.error), []);
  for (const s of [await state(), await reopen()]) {
    const have = s.accounts.map((a) => a.address);
    for (const k of keys) assert.ok(have.includes(privateKeyToAccount(k).address), 'an imported key is missing');
    assert.equal(s.accounts.length, 6);
    assert.equal(new Set(have).size, 6);
    assert.deepEqual(s.wallets.map((w) => w.name), ['Home', 'Second']);
    assert.equal(s.accounts[0].name, 'Main');
    assert.ok(s.accounts.some((a) => a.name === 'Key A'));
  }
});

test('the same key from two windows is added once, and a change that is refused writes nothing', async () => {
  const key = generatePrivateKey(), before = (await state()).accounts.length;
  const r = await Promise.all([ui('importKey', { key }), ui('importKey', { key })]);
  assert.deepEqual(r.map((x) => !!x.error).sort(), [false, true]);
  assert.equal((await state()).accounts.length, before + 1);
  const box = JSON.stringify((await L.get('box')).box);
  assert.ok((await ui('renameAccount', { index: 99, name: 'x' })).error);
  assert.ok((await ui('importKey', { key })).error);
  assert.equal(JSON.stringify((await L.get('box')).box), box);
});

test('a lock while an account is being added: the wallet stays locked, and the account is there after the unlock', async () => {
  const before = (await state()).accounts.length;
  const seal = crypto.subtle.encrypt; // the lock comes while the box is being sealed
  crypto.subtle.encrypt = async function (...a) { crypto.subtle.encrypt = seal; await ui('lock'); return seal.apply(crypto.subtle, a); };
  try { await ui('addAccount'); } finally { crypto.subtle.encrypt = seal; }
  assert.equal((await S.get('vault')).vault, undefined, 'the vault came back after the lock');
  assert.equal((await state()).unlocked, false);
  assert.match((await ui('addAccount')).error, /Unlock the wallet first/);
  assert.equal((await ui('unlock', { password: pw })).error, undefined);
  assert.equal((await state()).accounts.length, before + 1);
});
