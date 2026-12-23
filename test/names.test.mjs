// OysBio Names in the wallet (0.10.12): an optional, free name for an account. Mainnet shows nothing of it while its
// registry address is empty; a wallet without a name works as before; a name on Send always resolves on the chain.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData, encodeFunctionResult, recoverTypedDataAddress, getAddress } from 'viem';
import { load, ui, L, chain, RPC, server } from './fake-chrome.mjs';
import { NAMES, namesOf, namesTyped, NAMES_READ_ABI, recipientKind, statusWords, expiryWords } from '../src/core/names-net.js';
import { namesTypedData, nameCommitment } from '../src/core/names.js';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => fs.readFileSync(path.join(HERE, '..', 'src', ...p), 'utf8');

const TESTNET = { key: 'testnet', oysbio: true, id: 69798 }, MAINNET = { key: 'mainnet', oysbio: true, id: 69797 };

// ---- the background, against the fake chain ----
const CONTRACT = NAMES.testnet.contract.toLowerCase();
const held = new Map(); // address(lower) -> [name, expiry]
let lastRelay = null, lastCommit = null;
chain.call = (c) => {
  if (String(c.to).toLowerCase() !== CONTRACT) return '0x';
  const { functionName, args } = decodeFunctionData({ abi: NAMES_READ_ABI, data: c.data });
  const out = (r) => encodeFunctionResult({ abi: NAMES_READ_ABI, functionName, result: r });
  if (functionName === 'difficulty') return out(18);
  if (functionName === 'nonces') return out(0n);
  if (functionName === 'heldBy') return out(held.get(args[0].toLowerCase()) || ['', 0n]);
  if (functionName === 'addressOf') { const e = [...held.entries()].find(([, v]) => v[0] === args[0]); return out(e ? getAddress(e[0]) : '0x0000000000000000000000000000000000000000'); }
  if (functionName === 'statusOf') { const taken = [...held.values()].some((v) => v[0] === args[0]); return out([taken ? 3 : 2, '0x0000000000000000000000000000000000000000', 0n, '']); }
  return '0x';
};
const TX = '0x' + 'cd'.repeat(32), TXC = '0x' + 'ce'.repeat(32);
// the commitment is mined in block 14; the fake chain is at block 16, so the registration may follow at once
const receipt = (hash, blockNumber) => ({ transactionHash: hash, transactionIndex: '0x0', blockHash: '0x' + '1'.repeat(64), blockNumber, from: '0x' + '0'.repeat(40), to: CONTRACT, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' });
chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' && m.params[0] === TX ? receipt(TX, '0x10')
  : m.method === 'eth_getTransactionReceipt' && m.params[0] === TXC ? receipt(TXC, '0xe') : undefined);
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  if (String(url) === NAMES.testnet.commit) {
    lastCommit = JSON.parse(o.body);
    return new Response(JSON.stringify({ ok: true, action: 'commit', owner: lastCommit.owner, txHash: TXC }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (String(url) !== NAMES.testnet.relay) return realFetch(url, o);
  lastRelay = JSON.parse(o.body);
  if (lastRelay.action === 'register') held.set(lastRelay.owner.toLowerCase(), [lastRelay.name, 1830000000n]);
  return new Response(JSON.stringify({ ok: true, action: lastRelay.action, name: lastRelay.name, owner: lastRelay.owner, txHash: TX }), { status: 200, headers: { 'content-type': 'application/json' } });
};

await load('background.js', 'bg-names.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
const me = (await ui('state')).accounts[0].address;

test('names: optional per network: Mainnet hidden while its address is empty, Testnet on, custom networks never', () => {
  assert.equal(namesOf(MAINNET), NAMES.mainnet.contract ? NAMES.mainnet : null);
  if (!NAMES.mainnet.contract) assert.equal(namesOf(MAINNET), null);
  assert.equal(namesOf(TESTNET).contract, '0x33298aa2d92a3e5bae9a49b5e8bf774dbb1fbe2a');
  assert.equal(NAMES.testnet.difficulty, 18);
  assert.equal(namesOf({ key: 'testnet', oysbio: false, id: 69798 }), null, 'a custom network named testnet gets no registry');
  assert.equal(namesOf({ key: 'mine', oysbio: true }), null);
});

test('names: what was typed in To: an address stays an address, a name is a name, the rest is neither', () => {
  assert.deepEqual(recipientKind('0x' + 'ab'.repeat(20)), { kind: 'address', address: '0x' + 'ab'.repeat(20) });
  assert.deepEqual(recipientKind(' Arnod07 '), { kind: 'name', name: 'arnod07' });
  assert.equal(recipientKind('abc').kind, 'none', 'too short');
  assert.equal(recipientKind('abcdefghijk').kind, 'none', 'too long');
  assert.equal(recipientKind('-arnod').kind, 'none');
  assert.equal(statusWords({ status: 'available' }, 'arnod07').tone, 'good');
  assert.match(statusWords({ status: 'lookalike', conflict: 'arnod07' }, 'arn0d07').text, /Too close to arnod07/);
  assert.equal(statusWords({ status: 'active' }, 'arnod07').tone, 'bad');
  const now = Date.parse('2026-12-23T00:00:00Z');
  assert.match(expiryWords(now / 1000 + 10 * 86400, now), /Free until 2027-01-02 \(10 days\)/);
  assert.match(expiryWords(now / 1000 - 5 * 86400, now), /renew within 25 days/);
  assert.equal(expiryWords(0), '');
});

test('names: the wallet copy of names.js is the canonical one (contracts/lib/names.mjs), when both are here', (t) => {
  const canon = path.join(HERE, '..', '..', 'contracts', 'lib', 'names.mjs');
  if (!fs.existsSync(canon)) return t.skip('contracts/ is not next to the wallet here');
  assert.equal(src('core', 'names.js').replace(/\r/g, ''), fs.readFileSync(canon, 'utf8').replace(/\r/g, ''));
});

test('names: optional in the popup: Skip on the name step, no name step where there is no registry, no name needed to send', () => {
  const p = src('popup.js');
  assert.match(p, /data-act="name-skip"/);
  assert.match(p, /\? 'Skip' : 'Cancel'/);
  assert.match(p, /r && r\.on \? go\('pickName', \{ first: true, pick: \{ q: '' \} \}\) : go\('home'\)/, 'backup-done goes home where names are off');
  assert.match(p, /if \(act === 'name-skip'\) return go\(view\.first \? 'home' : 'accounts'\)/);
  assert.match(p, /const nmOn = \(\) => !!\(nmState && nmState\.on/, 'nothing of names shows unless the registry answered on');
  assert.match(p, /!\/\^0x\/i\.test\(v\.to\.trim\(\)\)/, 'input starting with 0x is always an address, never a name');
  assert.match(p, /name verified on chain/);
  assert.match(p, /First time sending to/);
  assert.match(p, /nameDifficulty\(name, ns\.difficulty\)/, 'more work for short names');
  assert.match(p, /call\('nameCommit'/, 'register is two steps: reserve, then register');
  assert.match(p, /step 1 of 2/);
  assert.match(p, /round: BigInt\(nm\.expiry\)/, 'a renewal proof of work is bound to the current expiry');
});


test('names (background): Mainnet answers off; Testnet answers on with no name for a new wallet', async () => {
  await ui('setNetwork', { key: 'mainnet' });
  if (!NAMES.mainnet.contract) assert.deepEqual(await ui('namesState', { fresh: true }), { ok: true, on: false });
  await ui('setNetwork', { key: 'testnet' });
  const s = await ui('namesState', { fresh: true });
  assert.equal(s.ok, true);
  assert.equal(s.on, true);
  assert.equal(s.chainId, 69798);
  assert.equal(s.difficulty, 18);
  assert.deepEqual(s.names, {}, 'a wallet without a name: nothing to show, nothing needed');
});

test('names (background): a name nobody holds is a plain error, never a guess', async () => {
  const r = await ui('nameResolve', { name: 'nobody77' });
  assert.equal(r.ok, undefined);
  assert.match(r.error, /No wallet holds the name nobody77/);
  const bad = await ui('nameResolve', { name: '0x12' });
  assert.ok(bad.error);
  const st = await ui('nameStatus', { names: ['arnod07', 'ab'] });
  assert.deepEqual(st.list.map((x) => x.status), ['available', 'invalid']);
});

test('names (background): reserve first (commitment), then register: signed with the account, the relay sends it, the name then resolves', async () => {
  // without the reservation: nothing is signed or sent
  lastRelay = null;
  assert.match((await ui('nameAct', { action: 'register', name: 'Arnod07', powNonce: '12345', from: me, network: 'testnet' })).error, /not reserved first/);
  assert.equal(lastRelay, null);
  const c = await ui('nameCommit', { name: 'Arnod07', from: me, network: 'testnet' });
  assert.equal(c.ok, true, c.error);
  assert.equal(lastCommit.owner, me);
  assert.match(lastCommit.commitment, /^0x[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(lastCommit).includes('arnod07'), false, 'the commitment hides the name');
  const r = await ui('nameAct', { action: 'register', name: 'Arnod07', powNonce: '12345', from: me, network: 'testnet' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.name, 'arnod07');
  assert.equal(r.hash, TX);
  assert.equal(lastRelay.owner, me);
  assert.equal(lastRelay.powNonce, '12345');
  assert.equal(nameCommitment('arnod07', me, lastRelay.secret, 69798, NAMES.testnet.contract), lastCommit.commitment, 'the registration reveals the reserved name');
  // the secret is used once: a second registration needs a new reservation
  assert.match((await ui('nameAct', { action: 'register', name: 'arnod07', powNonce: '1', from: me, network: 'testnet' })).error, /not reserved first/);
  const typed = namesTypedData('register', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnod07', owner: me, powNonce: 12345n, nonce: 0n, deadline: lastRelay.deadline });
  assert.equal(await recoverTypedDataAddress({ ...typed, signature: lastRelay.sig }), me, 'the signature is the account\'s own');
  const res = await ui('nameResolve', { name: 'arnod07' });
  assert.equal(res.address, me);
  const s = await ui('namesState', {});
  assert.equal(s.names[me.toLowerCase()].name, 'arnod07', 'the cache is cleared after a change');
  // a window that showed another account, or another network, signs nothing
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnod07', from: '0x' + '11'.repeat(20), network: 'testnet' })).error);
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnod07', from: me, network: 'mainnet' })).error);
  assert.ok((await ui('nameAct', { action: 'register', name: 'other77', from: me, network: 'testnet' })).error, 'no proof of work, nothing sent');
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnod07', from: me, network: 'testnet' })).error, 'a renewal needs its proof of work too');
  assert.ok((await ui('nameCommit', { name: 'other77', from: me, network: 'mainnet' })).error);
  // a renewal with its proof of work is signed with it
  const rn = await ui('nameAct', { action: 'renew', name: 'arnod07', powNonce: '777', from: me, network: 'testnet' });
  assert.equal(rn.ok, true, rn.error);
  assert.equal(lastRelay.powNonce, '777');
  const typedR = namesTypedData('renew', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnod07', owner: me, powNonce: 777n, nonce: 0n, deadline: lastRelay.deadline });
  assert.equal(await recoverTypedDataAddress({ ...typedR, signature: lastRelay.sig }), me);
});

// NAMES-05 (internal security review 24 Dec 2026): a Release signature lets its holder free the name for anybody to take,
// so a site other than the OysBio ones cannot ask for any OysBio Names signature, nor for another contract, nor for long
test('names (sites): only the OysBio sites may ask for a names signature, for the built-in contract, at most a day ahead', () => {
  const now = 1_800_000_000;
  const rel = (o = {}) => namesTypedData('release', { chainId: 69798, contract: NAMES.testnet.contract, owner: '0x' + '22'.repeat(20), nonce: 0n, deadline: now + 3600, ...o });
  assert.equal(namesTyped(rel(), 'https://explorer-testnet.oys.bio', now).ok, true);
  assert.equal(namesTyped(rel(), 'https://app.oys.bio', now).ok, true);
  assert.match(namesTyped(rel(), 'https://evil.example', now).refuse, /^Only app\.oys\.bio/);
  // a page on this computer (a copy of the site served locally) is not an OysBio site: the wallet window that asks always
  // shows the origin Chrome reports, and for names messages only these three ever reach it
  for (const o of ['http://localhost:5173', 'http://127.0.0.1:4100', 'http://explorer-testnet.oys.bio', 'null']) assert.match(namesTyped(rel(), o, now).refuse, /^Only /, o);
  assert.match(namesTyped(rel(), 'https://explorer-testnet.oys.bio.evil.example', now).refuse, /^Only /);
  // the same message under another domain name is still caught by the contract address
  const renamed = { ...rel(), domain: { ...rel().domain, name: 'Totally Not Names' } };
  assert.match(namesTyped(renamed, 'https://evil.example', now).refuse, /^Only /);
  // another contract under the names domain, or the wrong chain
  assert.match(namesTyped(rel({ contract: '0x' + '33'.repeat(20) }), 'https://explorer-testnet.oys.bio', now).refuse, /not for the names contract/);
  assert.match(namesTyped(rel({ chainId: 69797 }), 'https://explorer.oys.bio', now).refuse, /not for the names contract/);
  assert.match(namesTyped(rel({ deadline: now + 2 * 86400 }), 'https://explorer-testnet.oys.bio', now).refuse, /longer than a day/);
  // any other typed data is not ours to judge
  assert.equal(namesTyped({ domain: { name: 'Permit2', chainId: 69798, verifyingContract: '0x' + '44'.repeat(20) }, message: {} }, 'https://evil.example', now), null);
  // the background asks before showing and again before signing
  const bg = src('background.js');
  assert.equal((bg.match(/namesTyped\(/g) || []).length, 2);
});
