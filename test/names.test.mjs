// OysBio Names in the wallet (0.10.12): an optional, free name for an account. Mainnet shows nothing of it while its
// registry address is empty; a wallet without a name works as before; a name on Send always resolves on the chain.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData, encodeFunctionResult, recoverTypedDataAddress, getAddress, parseTransaction, parseEther } from 'viem';
import { load, ui, L, chain, RPC, server } from './fake-chrome.mjs';
import { NAMES, namesOf, namesTyped, NAMES_READ_ABI, NAMES_WRITE_ABI, recipientKind, statusWords, expiryWords, shownExpiry, nameOfTokenId, nameCallNote, transferWarning } from '../src/core/names-net.js';
import { namesTypedData, nameCommitment, nameTokenId, NAME_PERMANENT } from '../src/core/names.js';
import { describeLocal } from '../src/core/requests.js';
import { encodeFunctionData, parseAbi } from 'viem';
const ERC721_EXTRA = parseAbi(['function transferFrom(address from, address to, uint256 tokenId)', 'function approve(address to, uint256 tokenId)', 'function setApprovalForAll(address operator, bool approved)']);

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => fs.readFileSync(path.join(HERE, '..', 'src', ...p), 'utf8');

const TESTNET = { key: 'testnet', oysbio: true, id: 69798 }, MAINNET = { key: 'mainnet', oysbio: true, id: 69797 };

// ---- the background, against the fake chain ----
const CONTRACT = NAMES.testnet.contract.toLowerCase();
const held = new Map(); // address(lower) -> [name, expiry] of its primary name
const extra = new Map(); // address(lower) -> [[name, expiry], ...]: its other names (contract 1.4.0: bought ones never expire)
let freeFrom = 0n; // freeRenewalFrom of every account
let lastRelay = null, lastCommit = null;
const expiryIn = (name) => { for (const [, v] of held) if (v[0] === name) return v[1]; for (const [, l] of extra) for (const v of l) if (v[0] === name) return v[1]; return 0n; };
chain.call = (c) => {
  if (String(c.to).toLowerCase() !== CONTRACT) return '0x';
  const { functionName, args } = decodeFunctionData({ abi: NAMES_READ_ABI, data: c.data });
  const out = (r) => encodeFunctionResult({ abi: NAMES_READ_ABI, functionName, result: r });
  if (functionName === 'difficulty') return out(18);
  if (functionName === 'nonces') return out(0n);
  if (functionName === 'heldBy') return out(held.get(args[0].toLowerCase()) || ['', 0n]);
  if (functionName === 'addressOf') { const e = [...held.entries()].find(([, v]) => v[0] === args[0]); return out(e ? getAddress(e[0]) : '0x0000000000000000000000000000000000000000'); }
  const FEE = parseEther('1000');
  if (functionName === 'fee') return out(FEE);
  if (functionName === 'registrationFee') return out(held.has(args[0].toLowerCase()) ? FEE : 0n);
  // contract 1.4.0 has no renewalFee: the read ABI cannot even ask for it (decodeFunctionData throws on an unknown call)
  if (functionName === 'freeRenewalFrom') return out(freeFrom);
  if (functionName === 'isPermanent') return out(expiryIn(args[0]) === NAME_PERMANENT);
  if (functionName === 'expiryOf') return out(expiryIn(args[0]) || 0n);
  if (functionName === 'namesOf') { const a = args[0].toLowerCase(), l = [...(held.has(a) ? [held.get(a)] : []), ...(extra.get(a) || [])]; return out([l.map((x) => x[0]), l.map((x) => x[1]), BigInt(l.length)]); }
  if (functionName === 'statusOf') { const taken = [...held.values()].some((v) => v[0] === args[0]); return out([taken ? 3 : 2, '0x0000000000000000000000000000000000000000', 0n, '']); }
  return '0x';
};
const TX = '0x' + 'cd'.repeat(32), TXC = '0x' + 'ce'.repeat(32);
// the commitment is mined in block 14; the fake chain is at block 16, so the registration may follow at once
const receipt = (hash, blockNumber) => ({ transactionHash: hash, transactionIndex: '0x0', blockHash: '0x' + '1'.repeat(64), blockNumber, from: '0x' + '0'.repeat(40), to: CONTRACT, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' });
chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' && m.params[0] === TX ? receipt(TX, '0x10')
  : m.method === 'eth_getTransactionReceipt' && m.params[0] === TXC ? receipt(TXC, '0xe')
  : m.method === 'eth_getTransactionReceipt' ? receipt(m.params[0], '0xe') : undefined);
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
  assert.equal(namesOf(TESTNET).contract, '0x41a812f565e941b722b1c059f714e57b76038313');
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
  assert.match(expiryWords(now / 1000 + 10 * 86400, now), /Runs until 2027-01-02 \(10 days\)/);
  assert.match(expiryWords(now / 1000 - 5 * 86400, now), /renew within 25 days/);
  assert.equal(expiryWords(0), '');
  // contract 1.4.0: a bought name's expiry is type(uint64).max and never becomes a date, however it arrives
  assert.equal(NAME_PERMANENT, 2n ** 64n - 1n);
  for (const x of [NAME_PERMANENT, NAME_PERMANENT.toString(), Number(NAME_PERMANENT), '18446744073709551615']) assert.equal(expiryWords(x, now), 'Never expires', String(x));
  assert.equal(shownExpiry(NAME_PERMANENT), '18446744073709551615', 'handed to the popup as its exact decimal string');
  assert.equal(shownExpiry(1830000000n), 1830000000);
  assert.equal(shownExpiry(0n), 0);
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
  assert.match(p, /if \(act === 'name-skip'\) return view\.paid \? openNames\(\) : go\(view\.first \? 'home' : 'accounts'\)/);
  assert.match(p, /const nmOn = \(\) => !!\(nmState && nmState\.on/, 'nothing of names shows unless the registry answered on');
  assert.match(p, /!\/\^0x\/i\.test\(v\.to\.trim\(\)\)/, 'input starting with 0x is always an address, never a name');
  assert.match(p, /name verified on chain/);
  assert.match(p, /First time sending to/);
  assert.match(p, /nameDifficulty\(name, ns\.difficulty\)/, 'more work for short names');
  assert.match(p, /call\('nameCommit'/, 'register is two steps: reserve, then register');
  assert.match(p, /step 1 of 2/);
  assert.match(p, /round: BigInt\(nm\.expiry\)/, 'a renewal proof of work is bound to the current expiry');
});

test('names 1.4.0: no paid renewal anywhere: no renewalFee read, no payable renew, a bought name shows "Never expires"', () => {
  const bg = src('background.js'), p = src('popup.js'), net = src('core', 'names-net.js');
  for (const [f, text] of [['background.js', bg], ['popup.js', p], ['core/names-net.js', net]]) assert.doesNotMatch(text, /renewalFee/, `${f} reads no renewal fee`);
  assert.equal(NAMES_READ_ABI.some((x) => x.name === 'renewalFee'), false);
  assert.equal(NAMES_READ_ABI.some((x) => x.name === 'isPermanent'), true);
  assert.equal(NAMES_WRITE_ABI.some((x) => x.name === 'renew'), false, 'the account never sends a renewal itself (it is free, by the relay)');
  assert.doesNotMatch(p, /nm\.renewal|x\.renewal|action: 'renew', name: nm\.name, powNonce, from, network \}\);\s*view\.ask/, 'no per-name renewal price, no paid renewal ask');
  assert.doesNotMatch(bg, /action === 'renew'\) \{\s*if \(!\/\^/, 'nameTx has no renew action');
  // the popup: bought names never expire, the further name is paid once, free renewal only for free names in their window
  assert.match(p, /Buy another name: \$\{esc\(coinsOf\(h\.registrationFee, h\.symbol\)\)\} once/);
  assert.match(p, /No yearly fee, never expires\./);
  assert.match(p, /const forever = \(nm\) => !!\(nm && \(nm\.permanent \|\| isPermanentExpiry\(nm\.expiry\)\)\);/);
  assert.match(p, /const bought = forever\(nm\), grace = !bought && !!nm\.grace, open = !bought && renewOpen\(h\);/);
  assert.match(p, /\$\{open \? `<button class="btn ghost" data-act="nm-renew"/, 'Renew free only for a free name whose free renewal is open');
  assert.match(p, /free renewal opens on \$\{dayOf\(h\.freeRenewalFrom\)\}/);
  assert.match(p, /isPermanentExpiry\(view\.expiry\) \? 'Never expires/);
  assert.doesNotMatch(p, /or pay|renews for|a year, paid/i, 'no paid renewal text');
  // the primary name ran out while the account holds a bought name: offer the bought one as primary
  assert.match(p, /function primaryHintHtml\(h\)/);
  assert.match(p, /data-act="nm-primary" data-name="\$\{esc\(pick\.name\)\}" type="button"\$\{busy \? ' disabled' : ''\}>Make \$\{esc\(pick\.name\)\} primary/);
  assert.match(p, /\$\{primaryHintHtml\(h\)\}/);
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
  assert.match((await ui('nameAct', { action: 'register', name: 'arnod07', powNonce: '1', from: me, network: 'testnet' })).error, /already holds a name/, 'the relay takes a first name only');
  const h0 = held.get(me.toLowerCase()); held.delete(me.toLowerCase());
  assert.match((await ui('nameAct', { action: 'register', name: 'arnod07', powNonce: '1', from: me, network: 'testnet' })).error, /not reserved first/);
  held.set(me.toLowerCase(), h0);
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

// ---- contract 1.3.0/1.4.0: names are NFTs; a further name is paid once from the account and never expires; transfers warn ----
const sentCall = () => { const t = parseTransaction(chain.sent[chain.sent.length - 1]); return { t, d: decodeFunctionData({ abi: NAMES_WRITE_ABI, data: t.data }) }; };

test('names 1.3.0 (background): the free relay takes no second name; the account holds its names; release names the name', async () => {
  assert.ok(held.has(me.toLowerCase()), 'the earlier test registered arnod07');
  lastRelay = null;
  await ui('nameCommit', { name: 'second7', from: me, network: 'testnet' });
  assert.match((await ui('nameAct', { action: 'register', name: 'second7', powNonce: '1', from: me, network: 'testnet' })).error, /already holds a name/);
  assert.equal(lastRelay, null, 'nothing went to the relay');
  const h = await ui('nameHeld');
  assert.equal(h.on, true);
  assert.deepEqual(h.names.map((x) => [x.name, x.primary, x.permanent, x.grace, x.expiry]), [['arnod07', true, false, false, 1830000000]]);
  assert.equal('renewal' in h.names[0], false, 'contract 1.4.0: no renewal price');
  assert.equal(h.freeRenewalFrom, 0);
  assert.equal(h.registrationFee, '1000');
  assert.equal(h.fee, '1000');
  assert.match((await ui('nameAct', { action: 'release', from: me, network: 'testnet' })).error, /Not a wallet name/, 'a release names the name');
});

test('names 1.3.0 (background): a further name: own commitment, then register with exactly the price shown', async () => {
  const q = await ui('nameTx', { action: 'commit', name: 'second7', from: me, network: 'testnet' });
  assert.equal(q.ok, true, q.error);
  assert.equal(q.price, '0');
  const n0 = chain.sent.length;
  assert.match((await ui('nameTx', { action: 'register', name: 'second7', powNonce: '5', price: '1000', maxFee: q.maxFee, from: me, network: 'testnet', sign: true })).error, /not reserved first/);
  const c = await ui('nameTx', { action: 'commit', name: 'second7', price: '0', maxFee: q.maxFee, from: me, network: 'testnet', sign: true });
  assert.equal(c.ok, true, c.error);
  assert.equal(sentCall().d.functionName, 'commit');
  assert.equal(chain.sent.length, n0 + 1);
  const qr = await ui('nameTx', { action: 'register', name: 'second7', powNonce: '5', from: me, network: 'testnet' });
  assert.equal(qr.price, '1000');
  // a lower price than the contract asks: nothing is sent
  assert.match((await ui('nameTx', { action: 'register', name: 'second7', powNonce: '5', price: '1', maxFee: qr.maxFee, from: me, network: 'testnet', sign: true })).error, /price is now 1000/);
  assert.match((await ui('nameTx', { action: 'register', name: 'second7', powNonce: '5', price: '1000', from: me, network: 'testnet', sign: true })).error, /network fee first/);
  assert.equal(chain.sent.length, n0 + 1);
  // once mined, the chain holds second7 as a bought name: it never expires (contract 1.4.0)
  extra.set(me.toLowerCase(), [['second7', NAME_PERMANENT]]);
  const r = await ui('nameTx', { action: 'register', name: 'second7', powNonce: '5', price: '1000', maxFee: qr.maxFee, from: me, network: 'testnet', sign: true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.expiry, '18446744073709551615', 'a bought name\'s expiry reaches the popup as a string, never a date');
  assert.equal(expiryWords(r.expiry), 'Never expires');
  const { t, d } = sentCall();
  assert.equal(d.functionName, 'register');
  assert.equal(d.args[0], 'second7');
  assert.equal(t.value, parseEther('1000'), 'exactly the fee');
  assert.equal(nameCommitment('second7', me, d.args[2], 69798, NAMES.testnet.contract), decodeFunctionData({ abi: NAMES_WRITE_ABI, data: parseTransaction(chain.sent[n0]).data }).args[0]);
  // contract 1.4.0: there is no paid renewal: the account never sends one itself
  assert.match((await ui('nameTx', { action: 'renew', name: 'second7', powNonce: '9', from: me, network: 'testnet' })).error, /Unknown name action/);
  assert.match((await ui('nameTx', { action: 'renew', name: 'arnod07', powNonce: '9', from: me, network: 'testnet' })).error, /Unknown name action/);
  // the account's names: the free primary one and the bought one, which never expires and is never in grace
  const h = await ui('nameHeld');
  assert.deepEqual(h.names.map((x) => [x.name, x.primary, x.permanent, x.grace]), [['arnod07', true, false, false], ['second7', false, true, false]]);
  assert.equal(h.names[1].expiry, '18446744073709551615');
  assert.equal(h.registrationFee, '1000');
  // a bought name is never renewed: refused before anything is signed or sent
  lastRelay = null;
  assert.match((await ui('nameAct', { action: 'renew', name: 'second7', powNonce: '9', from: me, network: 'testnet' })).error, /bought and never expires/);
  assert.equal(lastRelay, null);
  // a free name renews free only from freeRenewalFrom (one free renewal per account per period)
  freeFrom = BigInt(Math.floor(Date.now() / 1000) + 30 * 86400);
  assert.match((await ui('nameAct', { action: 'renew', name: 'arnod07', powNonce: '9', from: me, network: 'testnet' })).error, /free renewal opens on \d{4}-\d{2}-\d{2}/);
  assert.equal(lastRelay, null);
  assert.equal((await ui('nameHeld')).freeRenewalFrom, Number(freeFrom));
  freeFrom = 0n;
  const rn = await ui('nameAct', { action: 'renew', name: 'arnod07', powNonce: '9', from: me, network: 'testnet' });
  assert.equal(rn.ok, true, rn.error);
  assert.equal(lastRelay.action, 'renew');
});

test('names 1.4.0 (background): a bought primary name is never expiring; a free primary in grace next to a bought name', async () => {
  const a = me.toLowerCase(), h0 = held.get(a), x0 = extra.get(a);
  try {
    // the bought name is the primary one: never in grace, its expiry the exact string
    held.set(a, ['second7', NAME_PERMANENT]); extra.set(a, [h0]);
    const s = await ui('namesState', { fresh: true });
    assert.deepEqual(s.names[a], { name: 'second7', expiry: '18446744073709551615', permanent: true, grace: false });
    // the free primary name ran out (grace period) while the account holds a bought one
    const ran = BigInt(Math.floor(Date.now() / 1000) - 5 * 86400);
    held.set(a, [h0[0], ran]); extra.set(a, x0);
    const s2 = await ui('namesState', { fresh: true });
    assert.equal(s2.names[a].grace, true);
    assert.equal(s2.names[a].permanent, false);
    const h = await ui('nameHeld');
    assert.deepEqual(h.names.map((x) => [x.name, x.primary, x.permanent, x.grace]), [['arnod07', true, false, true], ['second7', false, true, false]]);
    // making the bought one primary costs only the network fee
    const q = await ui('nameTx', { action: 'primary', name: 'second7', from: me, network: 'testnet' });
    assert.equal(q.ok, true, q.error);
    assert.equal(q.price, '0');
  } finally { held.set(a, h0); extra.set(a, x0); }
});

test('names 1.3.0 (background): a transfer goes only to the address typed twice, never to the account itself', async () => {
  const to = '0x' + '5a'.repeat(20);
  const base = { action: 'transfer', name: 'arnod07', from: me, network: 'testnet' };
  assert.match((await ui('nameTx', { ...base, to, again: '0x' + '5b'.repeat(20) })).error, /two addresses differ/);
  assert.match((await ui('nameTx', { ...base, to: me, again: me })).error, /this account/);
  assert.match((await ui('nameTx', { ...base, to: NAMES.testnet.contract, again: NAMES.testnet.contract })).error, /names contract itself/);
  assert.match((await ui('nameTx', { ...base, to: '0x12', again: '0x12' })).error, /full address/);
  const q = await ui('nameTx', { ...base, to, again: to.toUpperCase().replace('0X', '0x') });
  assert.equal(q.ok, true, q.error);
  const r = await ui('nameTx', { ...base, to, again: to, price: '0', maxFee: q.maxFee, sign: true });
  assert.equal(r.ok, true, r.error);
  const { t, d } = sentCall();
  assert.equal(d.functionName, 'safeTransferFrom');
  assert.deepEqual([d.args[0], d.args[1], d.args[2]], [me, getAddress(to), nameTokenId('arnod07')]);
  assert.equal(t.value ?? 0n, 0n);
});

test('names 1.3.0 (sites, NAMES-05): a site moving a name gets the strong warning; token ids read back to names', () => {
  const c = namesOf(TESTNET), to = '0x' + '77'.repeat(20);
  assert.equal(nameOfTokenId(nameTokenId('arnod07')), 'arnod07');
  assert.equal(nameOfTokenId(1n), '');
  assert.equal(nameOfTokenId(nameTokenId('abcde') + 1n), '');
  const tx = (functionName, args) => ({ to: c.contract, data: encodeFunctionData({ abi: [...NAMES_WRITE_ABI, ...ERC721_EXTRA], functionName, args }) });
  const n1 = nameCallNote(describeLocal(tx('safeTransferFrom', [me, to, nameTokenId('arnod07')])), c, tx('safeTransferFrom', [me, to, nameTokenId('arnod07')]));
  assert.equal(n1.text, transferWarning('arnod07', getAddress(to)));
  assert.equal(n1.text, `After this, payments sent to arnod07 go to ${getAddress(to)}.`);
  const t2 = tx('transferFrom', [me, to, nameTokenId('arnod07')]);
  assert.match(nameCallNote(describeLocal(t2), c, t2).text, /After this, payments sent to arnod07 go to/);
  const t3 = tx('approve', [to, nameTokenId('arnod07')]);
  assert.match(nameCallNote(describeLocal(t3), c, t3).text, /take the wallet name arnod07/);
  const t4 = tx('setApprovalForAll', [to, true]);
  assert.match(nameCallNote(describeLocal(t4), c, t4).text, /move every wallet name/);
  // another contract: not ours
  assert.equal(nameCallNote(describeLocal({ ...t2, to: '0x' + '88'.repeat(20) }), c, { ...t2, to: '0x' + '88'.repeat(20) }), null);
  const bg = src('background.js'), p = src('popup.js');
  assert.match(bg, /const nmNote = nameCallNote\(describeLocal\(tx\), namesOf\(n\), tx\);/);
  assert.match(p, /if \(d\.nameNote\) return/);
  assert.match(p, /transferWarning\(t\.name, t\.to\)/, 'the wallet\'s own Transfer screen shows the same warning');
  assert.match(p, /id="nt-again"/, 'the new address is typed twice');
  assert.match(p, /Buy for \$\{esc\(coinsOf\(view\.paid\.price, view\.paid\.symbol\)\)\} once/, 'the price (paid once) is on the button before anything is signed');
});
