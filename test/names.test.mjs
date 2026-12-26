// OysBio Names in the wallet (0.10.15): an optional, free name for an account, on Mainnet and Testnet (contract 1.6.0; the
// older 1.4.0/1.5.0 behaviour is still covered where the wallet reads the version); a wallet without a name works as before; a name on Send always resolves on the chain. On Mainnet the
// reservation is signed by the account and carries the relay's proof of work (security review 23 Dec 2026, SR-01/SR-13).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData, encodeFunctionResult, recoverTypedDataAddress, getAddress, parseTransaction, parseEther } from 'viem';
import { load, ui, L, chain, RPC, server } from './fake-chrome.mjs';
import { NAMES, NAMES_ORIGINS, namesOf, namesTyped, NAMES_READ_ABI, NAMES_WRITE_ABI, recipientKind, statusWords, expiryWords, shownExpiry, nameOfTokenId, nameCallNote, transferWarning, commitWorkOf, MAX_COMMIT_BITS, namesV15, namesV16, REMINT_SAME_BLOCK, isRemintSameBlock, RELAY_TRIES } from '../src/core/names-net.js';
import { namesTypedData, nameCommitment, nameTokenId, NAME_PERMANENT, commitPowHash, powOk } from '../src/core/names.js';
import { describeLocal } from '../src/core/requests.js';
import { encodeFunctionData, parseAbi } from 'viem';
const ERC721_EXTRA = parseAbi(['function transferFrom(address from, address to, uint256 tokenId)', 'function approve(address to, uint256 tokenId)', 'function setApprovalForAll(address operator, bool approved)']);

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => fs.readFileSync(path.join(HERE, '..', 'src', ...p), 'utf8');

const TESTNET = { key: 'testnet', oysbio: true, id: 69798 }, MAINNET = { key: 'mainnet', oysbio: true, id: 69797 };

// ---- the background, against the fake chain ----
const CONTRACT = NAMES.testnet.contract.toLowerCase(), MCONTRACT = NAMES.mainnet.contract.toLowerCase();
const held = new Map(); // address(lower) -> [name, expiry] of its primary name
const extra = new Map(); // address(lower) -> [[name, expiry], ...]: its other names (contract 1.4.0: bought ones never expire)
let freeFrom = 0n; // freeRenewalFrom of every account
let version = '1.6.0'; // OysBioNames.VERSION (null: the call cannot be read)
// contract 1.6.0: the registrant of each name is its holder, except the names in `received` (registered by OTHER_REG)
const received = new Set();
const OTHER_REG = '0x00000000000000000000000000000000000000bb';
let lastRelay = null, lastCommit = null, lastCommitUrl = '', lastRelayUrl = '', relayCalls = 0;
// the explorers' GET /api/names (relay.commitWork) as the tests set it; null: the server cannot be reached
const info = { testnet: null, mainnet: null };
let infoReads = 0, commitCalls = 0;
// the Mainnet relay's checks of a reservation (explorer/lib/names-relay.js apiCommit): signed only, with its work
let commitNeedsBits = 0;
// the relay's answers to a renewal (409: a name received by a transfer in its period, SR-04) and to an early registration
let renew409 = false, tooNewOnce = false, tooNewAlways = false;
const expiryIn = (name) => { for (const [, v] of held) if (v[0] === name) return v[1]; for (const [, l] of extra) for (const v of l) if (v[0] === name) return v[1]; return 0n; };
chain.call = (c) => {
  if (![CONTRACT, MCONTRACT].includes(String(c.to).toLowerCase())) return '0x';
  const { functionName, args } = decodeFunctionData({ abi: NAMES_READ_ABI, data: c.data });
  const out = (r) => encodeFunctionResult({ abi: NAMES_READ_ABI, functionName, result: r });
  if (functionName === 'difficulty') return out(18);
  if (functionName === 'VERSION') return version == null ? '0x' : out(version);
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
  if (functionName === 'registrant') {
    const name = nameOfTokenId(BigInt(args[0]));
    if (received.has(name)) return out(OTHER_REG);
    for (const [a, v] of held) if (v[0] === name) return out(getAddress(a));
    for (const [a, l] of extra) for (const v of l) if (v[0] === name) return out(getAddress(a));
    return out('0x0000000000000000000000000000000000000000');
  }
  if (functionName === 'namesOf') { const a = args[0].toLowerCase(), l = [...(held.has(a) ? [held.get(a)] : []), ...(extra.get(a) || [])]; return out([l.map((x) => x[0]), l.map((x) => x[1]), BigInt(l.length)]); }
  if (functionName === 'statusOf') { const taken = [...held.values()].some((v) => v[0] === args[0]); return out([taken ? 3 : 2, '0x0000000000000000000000000000000000000000', 0n, '']); }
  return '0x';
};
const TX = '0x' + 'cd'.repeat(32), TXC = '0x' + 'ce'.repeat(32);
// the relay's commitment is mined in block 13 and the account's own in block 14; the fake chain is at block 16, so the
// registration may follow at once (the wallet waits for COMMIT_BLOCKS + 1 after the relay's, review NR3-06)
const receipt = (hash, blockNumber) => ({ transactionHash: hash, transactionIndex: '0x0', blockHash: '0x' + '1'.repeat(64), blockNumber, from: '0x' + '0'.repeat(40), to: CONTRACT, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' });
chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' && m.params[0] === TX ? receipt(TX, '0x10')
  : m.method === 'eth_getTransactionReceipt' && m.params[0] === TXC ? receipt(TXC, '0xd')
  : m.method === 'eth_getTransactionReceipt' ? receipt(m.params[0], '0xe') : undefined);
const realFetch = globalThis.fetch;
const json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, o) => {
  const u = String(url);
  for (const k of ['testnet', 'mainnet']) {
    if (u === NAMES[k].info) { infoReads++; const v = typeof info[k] === 'function' ? info[k]() : info[k]; return v ? json(v) : json({ error: 'down' }, 502); }
  }
  if (u === NAMES.testnet.commit || u === NAMES.mainnet.commit) {
    commitCalls++;
    lastCommitUrl = u;
    lastCommit = JSON.parse(o.body);
    if (u === NAMES.mainnet.commit && commitNeedsBits) {
      const b = lastCommit;
      const good = Number.isInteger(b.workDay) && /^\d{1,78}$/.test(String(b.workNonce ?? '')) && powOk(commitPowHash(b.commitment, b.owner, 69797, NAMES.mainnet.contract, b.workDay, BigInt(b.workNonce)), commitNeedsBits);
      if (!good) return json({ error: `This reservation needs the relay's proof of work (${commitNeedsBits} bits, relay.commitWork in GET /api/names). Update the page or the wallet and try again.` }, 400);
      if (!b.sig) return json({ error: 'The free name relay takes no more unsigned reservations today.' }, 503);
    }
    return json({ ok: true, action: 'commit', owner: lastCommit.owner, txHash: TXC });
  }
  if (u !== NAMES.testnet.relay && u !== NAMES.mainnet.relay) return realFetch(url, o);
  lastRelayUrl = u;
  relayCalls++;
  lastRelay = JSON.parse(o.body);
  if (lastRelay.action === 'renew' && renew409) return json({ error: 'This name came to this wallet by a transfer in its current period, so the free relay does not renew it. Renew it from the wallet itself (the wallet pays the gas).' }, 409);
  if (lastRelay.action === 'register' && tooNewAlways) return json({ error: 'The reservation of this name is still too new. Wait a few seconds and try again.' }, 400);
  if (lastRelay.action === 'register' && tooNewOnce) { tooNewOnce = false; return json({ error: 'The reservation of this name is still too new. Wait a few seconds and try again.' }, 400); }
  if (lastRelay.action === 'register') held.set(lastRelay.owner.toLowerCase(), [lastRelay.name, 1830000000n]);
  return new Response(JSON.stringify({ ok: true, action: lastRelay.action, name: lastRelay.name, owner: lastRelay.owner, txHash: TX }), { status: 200, headers: { 'content-type': 'application/json' } });
};

await load('background.js', 'bg-names.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
const me = (await ui('state')).accounts[0].address;

test('names: per network: Mainnet and Testnet 1.6.0 on, custom networks never', () => {
  assert.equal(namesOf(MAINNET).contract, '0xa459cb73a9b8d8d8201b989647585eea740c9245', 'the live Mainnet registry (1.6.0 from block 791,704, chain/mainnet/contracts.json)');
  assert.equal(NAMES.mainnet.difficulty, 18);
  assert.equal(NAMES.mainnet.relay, 'https://explorer.oys.bio/api/names/relay');
  assert.equal(NAMES.mainnet.commit, 'https://explorer.oys.bio/api/names/commit');
  assert.equal(NAMES.mainnet.info, 'https://explorer.oys.bio/api/names');
  assert.equal(NAMES.mainnet.commitBits, 18, 'the Mainnet relay default (NAMES_RELAY_COMMIT_BITS_MAINNET)');
  // Testnet: the 1.6.0 registry (from block 897,645; 1.4.0 retired), the same relay, and no built-in reservation work
  assert.equal(namesOf(TESTNET).contract, '0x6983f4c0054bb241ff9fa9460a9633c3bbad5bfd');
  for (const k of ['mainnet', 'testnet']) assert.match(NAMES[k].contract, /^0x[0-9a-f]{40}$/, 'lower-case, so the comparisons stay simple');
  assert.equal(NAMES.testnet.relay, 'https://explorer-testnet.oys.bio/api/names/relay');
  assert.equal(NAMES.testnet.commit, 'https://explorer-testnet.oys.bio/api/names/commit');
  assert.equal(NAMES.testnet.commitBits, 0);
  assert.equal(NAMES.testnet.difficulty, 18);
  assert.equal(namesOf({ key: 'mainnet', oysbio: false, id: 69797 }), null, 'a custom network named mainnet gets no registry');
  assert.equal(namesOf({ key: 'testnet', oysbio: false, id: 69798 }), null, 'a custom network named testnet gets no registry');
  assert.equal(namesOf({ key: 'mine', oysbio: true }), null);
});

test('names: what was typed in To: an address stays an address, a name is a name, the rest is neither', () => {
  assert.deepEqual(recipientKind('0x' + 'ab'.repeat(20)), { kind: 'address', address: '0x' + 'ab'.repeat(20) });
  assert.deepEqual(recipientKind(' Arnold07 '), { kind: 'name', name: 'arnold07' });
  assert.equal(recipientKind('abc').kind, 'none', 'too short');
  assert.equal(recipientKind('abcdefghijk').kind, 'none', 'too long');
  assert.equal(recipientKind('-arnold').kind, 'none');
  assert.equal(statusWords({ status: 'available' }, 'arnold07').tone, 'good');
  assert.match(statusWords({ status: 'lookalike', conflict: 'arnold07' }, 'arn0ld07').text, /Too close to arnold07/);
  assert.equal(statusWords({ status: 'active' }, 'arnold07').tone, 'bad');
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
  // the account sends a renewal itself only after the relay refused it (SR-04), and never with coins: renew is not payable
  assert.equal(NAMES_WRITE_ABI.find((x) => x.name === 'renew').stateMutability, 'nonpayable');
  assert.equal(NAMES_WRITE_ABI.filter((x) => x.stateMutability === 'payable').map((x) => x.name).join(), 'register,makePermanent', 'only a further name and Keep forever (1.6.0, the fee once) cost coins');
  assert.doesNotMatch(p, /nm\.renewal|x\.renewal|action: 'renew', name: nm\.name, powNonce, from, network \}\);\s*view\.ask/, 'no per-name renewal price, no paid renewal ask');
  assert.match(bg, /\} else if \(action === 'renew'\) \{[\s\S]{0,400}await renewable\(n, c, nm, address\);\s*fn = 'renew'; args = \[nm, BigInt\(powNonce\)\];/, 'nameTx renew: only a free name in its renewal window, no value');
  // the popup: bought names never expire, the further name is paid once, free renewal only for free names in their window
  assert.match(p, /Buy another name: \$\{esc\(coinsOf\(h\.registrationFee, h\.symbol\)\)\} once/);
  assert.match(p, /No yearly fee, never expires\./);
  assert.match(p, /const forever = \(nm\) => !!\(nm && \(nm\.permanent \|\| isPermanentExpiry\(nm\.expiry\)\)\);/);
  assert.match(p, /const bought = forever\(nm\), grace = !bought && !!nm\.grace, mine = nm\.renews !== false, open = !bought && mine && renewOpen\(h\);/);
  assert.match(p, /\$\{open \? html`<button class="btn ghost" data-act="nm-renew"/, 'Renew free only for a free name whose free renewal is open');
  assert.match(p, /free renewal opens on \$\{dayOf\(h\.freeRenewalFrom\)\}/);
  assert.match(p, /isPermanentExpiry\(view\.expiry\) \? 'Never expires/);
  assert.doesNotMatch(p, /or pay|renews for|a year, paid/i, 'no paid renewal text');
  // the primary name ran out while the account holds a bought name: offer the bought one as primary
  assert.match(p, /function primaryHintHtml\(h\)/);
  assert.match(p, /data-act="nm-primary" data-name="\$\{esc\(pick\.name\)\}" type="button"\$\{busy \? ' disabled' : ''\}>Make \$\{esc\(pick\.name\)\} primary/);
  assert.match(p, /\$\{ask \? '' : primaryHintHtml\(h\)\}/, 'on the Names screen, unless a confirmation is open');
});


test('names (background): Mainnet and Testnet answer on with no name for a new wallet', async () => {
  await ui('setNetwork', { key: 'mainnet' });
  const m = await ui('namesState', { fresh: true });
  assert.equal(m.on, true);
  assert.equal(m.chainId, 69797);
  assert.equal(m.contract, NAMES.mainnet.contract);
  assert.deepEqual(m.names, {});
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
  const st = await ui('nameStatus', { names: ['arnold07', 'ab'] });
  assert.deepEqual(st.list.map((x) => x.status), ['available', 'invalid']);
});

test('names (background): reserve first (commitment), then register: signed with the account, the relay sends it, the name then resolves', async () => {
  // without the reservation: nothing is signed or sent
  lastRelay = null;
  assert.match((await ui('nameAct', { action: 'register', name: 'Arnold07', powNonce: '12345', from: me, network: 'testnet' })).error, /not reserved first/);
  assert.equal(lastRelay, null);
  const c = await ui('nameCommit', { name: 'Arnold07', from: me, network: 'testnet' });
  assert.equal(c.ok, true, c.error);
  assert.equal(lastCommitUrl, NAMES.testnet.commit);
  assert.equal(lastCommit.owner, me);
  // Testnet unchanged: the relay there asks for no work, so none is made or sent (also when its rules cannot be read)
  assert.deepEqual(Object.keys(lastCommit).sort(), ['commitment', 'deadline', 'owner', 'sig']);
  assert.match(lastCommit.commitment, /^0x[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(lastCommit).includes('arnold07'), false, 'the commitment hides the name');
  // contract 1.5.0 relay (review IR-3): the reservation request carries the account's off-chain Commit signature
  assert.ok(lastCommit.deadline > Date.now() / 1000 && lastCommit.deadline <= Date.now() / 1000 + 86400, 'a deadline within a day');
  const typedC = namesTypedData('commit', { chainId: 69798, contract: NAMES.testnet.contract, commitment: lastCommit.commitment, owner: me, deadline: lastCommit.deadline });
  assert.equal(typedC.primaryType, 'Commit');
  assert.equal(await recoverTypedDataAddress({ ...typedC, signature: lastCommit.sig }), me, 'the reservation is signed by the account');
  assert.equal(namesTyped(typedC, 'https://explorer-testnet.oys.bio').ok, true, 'the explorer may ask for the Commit signature');
  const r = await ui('nameAct', { action: 'register', name: 'Arnold07', powNonce: '12345', from: me, network: 'testnet' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.name, 'arnold07');
  assert.equal(r.hash, TX);
  assert.equal(lastRelay.owner, me);
  assert.equal(lastRelay.powNonce, '12345');
  assert.equal(nameCommitment('arnold07', me, lastRelay.secret, 69798, NAMES.testnet.contract), lastCommit.commitment, 'the registration reveals the reserved name');
  // the secret is used once: a second registration needs a new reservation
  assert.match((await ui('nameAct', { action: 'register', name: 'arnold07', powNonce: '1', from: me, network: 'testnet' })).error, /already has a primary name/, 'the relay takes a first name only');
  const h0 = held.get(me.toLowerCase()); held.delete(me.toLowerCase());
  assert.match((await ui('nameAct', { action: 'register', name: 'arnold07', powNonce: '1', from: me, network: 'testnet' })).error, /not reserved first/);
  held.set(me.toLowerCase(), h0);
  // contract 1.5.0 (review IR-4): the Register signature binds the secret of the reservation
  const typed = namesTypedData('register', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnold07', owner: me, secret: lastRelay.secret, powNonce: 12345n, nonce: 0n, deadline: lastRelay.deadline });
  assert.deepEqual(typed.types.Register.map((x) => x.name), ['name', 'owner', 'secret', 'powNonce', 'nonce', 'deadline']);
  assert.equal(await recoverTypedDataAddress({ ...typed, signature: lastRelay.sig }), me, 'the signature is the account\'s own');
  const other = namesTypedData('register', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnold07', owner: me, secret: '0x' + '00'.repeat(32), powNonce: 12345n, nonce: 0n, deadline: lastRelay.deadline });
  assert.notEqual(await recoverTypedDataAddress({ ...other, signature: lastRelay.sig }), me, 'another secret does not match the signature');
  // the live Testnet contract 1.4.0 (wallet 0.10.12): the Register signature keeps the older type, without the secret
  version = '1.4.0'; const h1 = held.get(me.toLowerCase()); held.delete(me.toLowerCase());
  assert.equal((await ui('nameCommit', { name: 'arnold07', from: me, network: 'testnet' })).ok, true);
  const r14 = await ui('nameAct', { action: 'register', name: 'arnold07', powNonce: '12345', from: me, network: 'testnet' });
  assert.equal(r14.ok, true, r14.error);
  const legacy = namesTypedData('register', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnold07', owner: me, powNonce: 12345n, nonce: 0n, deadline: lastRelay.deadline });
  assert.deepEqual(legacy.types.Register.map((x) => x.name), ['name', 'owner', 'powNonce', 'nonce', 'deadline']);
  assert.equal(await recoverTypedDataAddress({ ...legacy, signature: lastRelay.sig }), me, 'a 1.4.0 contract gets the 1.4.0 signature');
  version = '1.6.0'; held.set(me.toLowerCase(), h1);
  const res = await ui('nameResolve', { name: 'arnold07' });
  assert.equal(res.address, me);
  const s = await ui('namesState', {});
  assert.equal(s.names[me.toLowerCase()].name, 'arnold07', 'the cache is cleared after a change');
  // a window that showed another account, or another network, signs nothing
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnold07', from: '0x' + '11'.repeat(20), network: 'testnet' })).error);
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnold07', from: me, network: 'mainnet' })).error);
  assert.ok((await ui('nameAct', { action: 'register', name: 'other77', from: me, network: 'testnet' })).error, 'no proof of work, nothing sent');
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnold07', from: me, network: 'testnet' })).error, 'a renewal needs its proof of work too');
  assert.ok((await ui('nameCommit', { name: 'other77', from: me, network: 'mainnet' })).error);
  // a renewal with its proof of work is signed with it
  const rn = await ui('nameAct', { action: 'renew', name: 'arnold07', powNonce: '777', from: me, network: 'testnet' });
  assert.equal(rn.ok, true, rn.error);
  assert.equal(lastRelay.powNonce, '777');
  const typedR = namesTypedData('renew', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnold07', owner: me, powNonce: 777n, nonce: 0n, deadline: lastRelay.deadline });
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
  // shows the origin Chrome reports, and for names messages only these four ever reach it
  for (const o of ['http://localhost:5173', 'http://127.0.0.1:4100', 'http://explorer-testnet.oys.bio', 'null']) assert.match(namesTyped(rel(), o, now).refuse, /^Only /, o);
  assert.match(namesTyped(rel(), 'https://explorer-testnet.oys.bio.evil.example', now).refuse, /^Only /);
  // E3 (audit 25 Dec 2026): email.oys.bio registers names for OysBio Mail through the same free relay (Commit, then Register,
  // an hour ahead): one more exact https origin, nothing around it
  assert.deepEqual(NAMES_ORIGINS, ['https://app.oys.bio', 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio', 'https://email.oys.bio']);
  const owner = '0x' + '22'.repeat(20);
  for (const net of [{ chainId: 69797, contract: NAMES.mainnet.contract }, { chainId: 69798, contract: NAMES.testnet.contract }]) {
    const commit = namesTypedData('commit', { ...net, commitment: '0x' + '0a'.repeat(32), owner, deadline: now + 3600 });
    const register = namesTypedData('register', { ...net, name: 'arnold07', owner, secret: '0x' + '0b'.repeat(32), powNonce: 7n, nonce: 0n, deadline: now + 3600 });
    assert.deepEqual(namesTyped(commit, 'https://email.oys.bio', now), { ok: true, kind: 'Commit' }, `commit ${net.chainId}`);
    assert.deepEqual(namesTyped(register, 'https://email.oys.bio', now), { ok: true, kind: 'Register' }, `register ${net.chainId}`);
  }
  for (const o of ['http://email.oys.bio', 'https://email.oys.bio.evil.example', 'https://x.email.oys.bio', 'https://email.oys.bio:8443', 'https://mail.oys.bio']) assert.match(namesTyped(rel(), o, now).refuse, /^Only app\.oys\.bio, explorer\.oys\.bio and email\.oys\.bio /, o);
  // the other bounds hold for it too: the built-in contract only, at most a day ahead
  assert.match(namesTyped(rel({ contract: '0x' + '33'.repeat(20) }), 'https://email.oys.bio', now).refuse, /not for the names contract/);
  assert.match(namesTyped(rel({ deadline: now + 2 * 86400 }), 'https://email.oys.bio', now).refuse, /longer than a day/);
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
  assert.ok(held.has(me.toLowerCase()), 'the earlier test registered arnold07');
  lastRelay = null;
  await ui('nameCommit', { name: 'second7', from: me, network: 'testnet' });
  assert.match((await ui('nameAct', { action: 'register', name: 'second7', powNonce: '1', from: me, network: 'testnet' })).error, /already has a primary name/);
  assert.equal(lastRelay, null, 'nothing went to the relay');
  const h = await ui('nameHeld');
  assert.equal(h.on, true);
  assert.deepEqual(h.names.map((x) => [x.name, x.primary, x.permanent, x.grace, x.expiry]), [['arnold07', true, false, false, 1830000000]]);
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
  // contract 1.4.0: there is no paid renewal: a bought name is never renewed, a free one never with coins (SR-04 own renewal)
  assert.match((await ui('nameTx', { action: 'renew', name: 'second7', powNonce: '9', from: me, network: 'testnet' })).error, /bought and never expires/);
  assert.match((await ui('nameTx', { action: 'renew', name: 'arnold07', from: me, network: 'testnet' })).error, /proof of work is missing/);
  assert.equal((await ui('nameTx', { action: 'renew', name: 'arnold07', powNonce: '9', from: me, network: 'testnet' })).price, '0');
  // the account's names: the free primary one and the bought one, which never expires and is never in grace
  const h = await ui('nameHeld');
  assert.deepEqual(h.names.map((x) => [x.name, x.primary, x.permanent, x.grace]), [['arnold07', true, false, false], ['second7', false, true, false]]);
  assert.equal(h.names[1].expiry, '18446744073709551615');
  assert.equal(h.registrationFee, '1000');
  // a bought name is never renewed: refused before anything is signed or sent
  lastRelay = null;
  assert.match((await ui('nameAct', { action: 'renew', name: 'second7', powNonce: '9', from: me, network: 'testnet' })).error, /bought and never expires/);
  assert.equal(lastRelay, null);
  // a free name renews free only from freeRenewalFrom (one free renewal per account per period)
  freeFrom = BigInt(Math.floor(Date.now() / 1000) + 30 * 86400);
  assert.match((await ui('nameAct', { action: 'renew', name: 'arnold07', powNonce: '9', from: me, network: 'testnet' })).error, /free renewal opens on \d{4}-\d{2}-\d{2}/);
  assert.equal(lastRelay, null);
  assert.equal((await ui('nameHeld')).freeRenewalFrom, Number(freeFrom));
  freeFrom = 0n;
  const rn = await ui('nameAct', { action: 'renew', name: 'arnold07', powNonce: '9', from: me, network: 'testnet' });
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
    assert.deepEqual(h.names.map((x) => [x.name, x.primary, x.permanent, x.grace]), [['arnold07', true, false, true], ['second7', false, true, false]]);
    // making the bought one primary costs only the network fee
    const q = await ui('nameTx', { action: 'primary', name: 'second7', from: me, network: 'testnet' });
    assert.equal(q.ok, true, q.error);
    assert.equal(q.price, '0');
  } finally { held.set(a, h0); extra.set(a, x0); }
});

test('names 1.3.0 (background): a transfer goes only to the address typed twice, never to the account itself', async () => {
  const to = '0x' + '5a'.repeat(20);
  const base = { action: 'transfer', name: 'arnold07', from: me, network: 'testnet' };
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
  assert.deepEqual([d.args[0], d.args[1], d.args[2]], [me, getAddress(to), nameTokenId('arnold07')]);
  assert.equal(t.value ?? 0n, 0n);
});

test('names 1.5.0 (background, review IR-4): cancel unused signatures: useNonce from the account, no name, no coins', async () => {
  const q = await ui('nameTx', { action: 'cancel', from: me, network: 'testnet' });
  assert.equal(q.ok, true, q.error);
  assert.equal(q.price, '0');
  const r = await ui('nameTx', { action: 'cancel', price: '0', maxFee: q.maxFee, from: me, network: 'testnet', sign: true });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.cancelled, true);
  const { t, d } = sentCall();
  assert.equal(d.functionName, 'useNonce');
  assert.equal(t.value ?? 0n, 0n);
  const p = src('popup.js');
  assert.match(p, /data-act="nm-sigs"/, 'the Names screen offers it');
  assert.match(p, /Received names do not become primary on their own/, 'the screen says a received name is not made primary');
});

test('names 1.3.0 (sites, NAMES-05): a site moving a name gets the strong warning; token ids read back to names', () => {
  const c = namesOf(TESTNET), to = '0x' + '77'.repeat(20);
  assert.equal(nameOfTokenId(nameTokenId('arnold07')), 'arnold07');
  assert.equal(nameOfTokenId(1n), '');
  assert.equal(nameOfTokenId(nameTokenId('abcde') + 1n), '');
  const tx = (functionName, args) => ({ to: c.contract, data: encodeFunctionData({ abi: [...NAMES_WRITE_ABI, ...ERC721_EXTRA], functionName, args }) });
  const n1 = nameCallNote(describeLocal(tx('safeTransferFrom', [me, to, nameTokenId('arnold07')])), c, tx('safeTransferFrom', [me, to, nameTokenId('arnold07')]));
  assert.equal(n1.text, transferWarning('arnold07', getAddress(to)));
  assert.equal(n1.text, `After this, payments sent to arnold07 go to ${getAddress(to)}.`);
  const t2 = tx('transferFrom', [me, to, nameTokenId('arnold07')]);
  assert.match(nameCallNote(describeLocal(t2), c, t2).text, /After this, payments sent to arnold07 go to/);
  const t3 = tx('approve', [to, nameTokenId('arnold07')]);
  assert.match(nameCallNote(describeLocal(t3), c, t3).text, /take the wallet name arnold07/);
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

// ---- wallet 0.10.13: Mainnet (contract 1.5.0, relay with SR-01 commit work, SR-04 own renewal) ----
const today = () => Math.floor(Date.now() / 86400000);
const mInfo = (bits, utcDay = today(), o = {}) => ({ ok: true, chainId: 69797, contract: NAMES.mainnet.contract, version: '1.6.0', relay: { commitWork: { bits, utcDay } }, ...o });

test('names 0.10.13: commitWorkOf: the relay rules for its own contract and chain, the built-in ones otherwise, never more than 24 bits', () => {
  const now = Date.now(), d = Math.floor(now / 86400000);
  assert.equal(MAX_COMMIT_BITS, 24);
  assert.deepEqual(commitWorkOf(null, NAMES.mainnet, 69797, now), { bits: 18, day: d }, 'Mainnet without the relay rules: its 18 bits');
  assert.deepEqual(commitWorkOf(null, NAMES.testnet, 69798, now), { bits: 0, day: d }, 'Testnet: no work');
  assert.deepEqual(commitWorkOf(mInfo(10, d + 1), NAMES.mainnet, 69797, now), { bits: 10, day: d + 1 }, 'the relay day, a day off at most');
  assert.deepEqual(commitWorkOf(mInfo(10, d + 5), NAMES.mainnet, 69797, now), { bits: 10, day: d }, 'a relay day far off: the own day');
  assert.deepEqual(commitWorkOf(mInfo(5, d, { contract: '0x' + '33'.repeat(20) }), NAMES.mainnet, 69797, now), { bits: 18, day: d }, 'rules of another contract do not count');
  assert.deepEqual(commitWorkOf(mInfo(5, d, { chainId: 69798 }), NAMES.mainnet, 69797, now), { bits: 18, day: d }, 'rules of another chain do not count');
  assert.deepEqual(commitWorkOf(mInfo('x', d), NAMES.mainnet, 69797, now), { bits: 18, day: d });
  assert.deepEqual(commitWorkOf({ chainId: 69798, contract: NAMES.testnet.contract, relay: { commitWork: { bits: 0, utcDay: d } } }, NAMES.testnet, 69798, now), { bits: 0, day: d });
  assert.equal(commitWorkOf(mInfo(24, d), NAMES.mainnet, 69797, now).bits, 24);
  assert.throws(() => commitWorkOf(mInfo(25, d), NAMES.mainnet, 69797, now), /more work than this wallet does/);
});

test('names 0.10.13 (background): a Mainnet reservation is signed for Mainnet and carries the relay\'s proof of work', async () => {
  await ui('setNetwork', { key: 'mainnet' });
  try {
    commitNeedsBits = 10; info.mainnet = mInfo(10);
    const n0 = commitCalls;
    const c = await ui('nameCommit', { name: 'mainnm7', from: me, network: 'mainnet' });
    assert.equal(c.ok, true, c.error);
    assert.equal(commitCalls, n0 + 1);
    assert.equal(lastCommitUrl, NAMES.mainnet.commit);
    assert.deepEqual(Object.keys(lastCommit).sort(), ['commitment', 'deadline', 'owner', 'sig', 'workDay', 'workNonce']);
    assert.equal(lastCommit.workDay, today());
    assert.ok(powOk(commitPowHash(lastCommit.commitment, me, 69797, NAMES.mainnet.contract, lastCommit.workDay, BigInt(lastCommit.workNonce)), 10));
    const typedC = namesTypedData('commit', { chainId: 69797, contract: NAMES.mainnet.contract, commitment: lastCommit.commitment, owner: me, deadline: lastCommit.deadline });
    assert.equal(await recoverTypedDataAddress({ ...typedC, signature: lastCommit.sig }), me, 'signed for Mainnet and its contract');
    assert.equal(namesTyped(typedC, 'https://explorer.oys.bio').ok, true, 'the Mainnet explorer may ask for it too');
    // the relay rules cannot be read: the built-in 18 bits
    commitNeedsBits = 18; info.mainnet = null;
    assert.equal((await ui('nameCommit', { name: 'mainnm8', from: me, network: 'mainnet' })).ok, true);
    assert.ok(powOk(commitPowHash(lastCommit.commitment, me, 69797, NAMES.mainnet.contract, lastCommit.workDay, BigInt(lastCommit.workNonce)), 18));
    // the rules changed between the read and the send: refused once for its work, read again, sent once more with it
    let reads = 0; commitNeedsBits = 8; info.mainnet = () => mInfo(reads++ ? 8 : 0);
    const n1 = commitCalls;
    const r = await ui('nameCommit', { name: 'mainnm9', from: me, network: 'mainnet' });
    assert.equal(r.ok, true, r.error);
    assert.equal(commitCalls, n1 + 2, 'one refusal, one retry');
    assert.ok(powOk(commitPowHash(lastCommit.commitment, me, 69797, NAMES.mainnet.contract, lastCommit.workDay, BigInt(lastCommit.workNonce)), 8));
    // the same rules again after a refusal: no loop
    commitNeedsBits = 8; info.mainnet = mInfo(0);
    const n2 = commitCalls;
    assert.match((await ui('nameCommit', { name: 'mainnm9', from: me, network: 'mainnet' })).error, /proof of work/);
    assert.equal(commitCalls, n2 + 1);
    // a relay asking for far more work than the wallet does: nothing is sent
    info.mainnet = mInfo(30);
    const n3 = commitCalls;
    assert.match((await ui('nameCommit', { name: 'mainnm9', from: me, network: 'mainnet' })).error, /more work than this wallet does/);
    assert.equal(commitCalls, n3);
  } finally { commitNeedsBits = 0; info.mainnet = null; await ui('setNetwork', { key: 'testnet' }); }
});

test('names 0.10.13 (background): the Mainnet relay asking 16 bits (as live on 24 Dec 2026): the wallet does 16; the built-in 18 still passes it', async () => {
  const d = today();
  assert.deepEqual(commitWorkOf(mInfo(16, d), NAMES.mainnet, 69797), { bits: 16, day: d }, 'the relay bits, not the built-in 18, and no floor');
  await ui('setNetwork', { key: 'mainnet' });
  try {
    commitNeedsBits = 16; info.mainnet = mInfo(16);
    const n0 = commitCalls;
    const c = await ui('nameCommit', { name: 'mainnm7', from: me, network: 'mainnet' });
    assert.equal(c.ok, true, c.error);
    assert.equal(commitCalls, n0 + 1, 'accepted at once');
    assert.ok(powOk(commitPowHash(lastCommit.commitment, me, 69797, NAMES.mainnet.contract, lastCommit.workDay, BigInt(lastCommit.workNonce)), 16));
    // the rules cannot be read: the built-in 18 bits are more than the relay's 16, so it is still accepted at once
    info.mainnet = null;
    const n1 = commitCalls;
    assert.equal((await ui('nameCommit', { name: 'mainnm8', from: me, network: 'mainnet' })).ok, true);
    assert.equal(commitCalls, n1 + 1);
    assert.ok(powOk(commitPowHash(lastCommit.commitment, me, 69797, NAMES.mainnet.contract, lastCommit.workDay, BigInt(lastCommit.workNonce)), 18));
  } finally { commitNeedsBits = 0; info.mainnet = null; await ui('setNetwork', { key: 'testnet' }); }
});

test('names 0.10.13 (background): a first name on Mainnet: reserved, then registered by the relay with the secret-bound signature, again when still too new', async () => {
  const a = me.toLowerCase(), h0 = held.get(a), x0 = extra.get(a);
  await ui('setNetwork', { key: 'mainnet' });
  try {
    held.delete(a); extra.delete(a);
    commitNeedsBits = 10; info.mainnet = mInfo(10);
    assert.equal((await ui('nameCommit', { name: 'mainnm7', from: me, network: 'mainnet' })).ok, true);
    tooNewOnce = true;
    const r = await ui('nameAct', { action: 'register', name: 'mainnm7', powNonce: '4242', from: me, network: 'mainnet' });
    assert.equal(r.ok, true, r.error);
    assert.equal(tooNewOnce, false, 'refused once as too new, then sent again');
    assert.equal(lastRelayUrl, NAMES.mainnet.relay);
    assert.equal(nameCommitment('mainnm7', me, lastRelay.secret, 69797, NAMES.mainnet.contract), lastCommit.commitment);
    const typed = namesTypedData('register', { chainId: 69797, contract: NAMES.mainnet.contract, name: 'mainnm7', owner: me, secret: lastRelay.secret, powNonce: 4242n, nonce: 0n, deadline: lastRelay.deadline });
    assert.deepEqual(typed.types.Register.map((x) => x.name), ['name', 'owner', 'secret', 'powNonce', 'nonce', 'deadline']);
    assert.equal(await recoverTypedDataAddress({ ...typed, signature: lastRelay.sig }), me);
  } finally {
    commitNeedsBits = 0; info.mainnet = null; tooNewOnce = false;
    if (h0) held.set(a, h0); if (x0) extra.set(a, x0);
    await ui('setNetwork', { key: 'testnet' });
  }
});

test('names 0.10.13 (background, SR-04): a name the relay does not renew is renewed from the account: renew(name, work), no coins', async () => {
  renew409 = true;
  try {
    const r = await ui('nameAct', { action: 'renew', name: 'arnold07', powNonce: '9', from: me, network: 'testnet' });
    assert.equal(r.ownRenew, true, r.error);
    assert.equal(r.name, 'arnold07');
    assert.match(r.text, /transfer/);
    const q = await ui('nameTx', { action: 'renew', name: 'arnold07', powNonce: '9', from: me, network: 'testnet' });
    assert.equal(q.ok, true, q.error);
    assert.equal(q.price, '0');
    assert.equal(q.powNonce, '9');
    assert.match((await ui('nameTx', { action: 'renew', name: 'arnold07', powNonce: '9', price: '1', maxFee: q.maxFee, from: me, network: 'testnet', sign: true })).error, /price is now 0/);
    const s = await ui('nameTx', { action: 'renew', name: 'arnold07', powNonce: '9', price: '0', maxFee: q.maxFee, from: me, network: 'testnet', sign: true });
    assert.equal(s.ok, true, s.error);
    const { t, d } = sentCall();
    assert.equal(d.functionName, 'renew');
    assert.deepEqual(d.args, ['arnold07', 9n]);
    assert.equal(t.value ?? 0n, 0n);
  } finally { renew409 = false; }
  const p = src('popup.js');
  assert.match(p, /if \(r\.ownRenew\)/, 'the popup asks before the account renews it itself');
  assert.match(p, /free of any fee/);
});

// ---- contract 1.6.0 (OYS-1172, OYS-1180; live 24 Dec 2026) ----
test('names 1.6.0 (background): only the registrant renews a free name free; a received one gets Keep forever (makePermanent, the fee once)', async () => {
  assert.equal(namesV16('1.6.0'), true); assert.equal(namesV16('1.10.0'), true); assert.equal(namesV16('2.0.0'), true);
  assert.equal(namesV16('1.5.0'), false); assert.equal(namesV16(''), false);
  const a = me.toLowerCase(), later = BigInt(Math.floor(Date.now() / 1000) + 200 * 86400), gone = BigInt(Math.floor(Date.now() / 1000) - 86400);
  const before = extra.get(a);
  extra.set(a, [...(before || []), ['gifted1', later], ['gifted2', gone], ['bought7', NAME_PERMANENT]]);
  received.add('gifted1'); received.add('gifted2');
  try {
    const h = await ui('nameHeld');
    assert.equal(h.on, true, h.error);
    assert.equal(h.v16, true);
    const row = (nm) => h.names.find((x) => x.name === nm);
    assert.deepEqual([row('arnold07').renews, row('arnold07').keep], [true, false], 'its own free name renews, nothing to keep');
    assert.deepEqual([row('gifted1').renews, row('gifted1').keep], [false, true], 'a received free name: no Renew, Keep forever');
    assert.deepEqual([row('gifted2').renews, row('gifted2').keep], [false, false], 'a received name that ran out can no longer be kept');
    assert.deepEqual([row('bought7').renews, row('bought7').keep], [false, false], 'a bought name needs neither');
    // Renew of a received name: refused before anything is signed or sent, with the way to keep it
    const r0 = relayCalls, n0 = chain.sent.length;
    assert.match((await ui('nameAct', { action: 'renew', name: 'gifted1', powNonce: '9', from: me, network: 'testnet' })).error, /gifted1 came to this account from another one, so it does not renew free[\s\S]*Keep it forever for 1,000 [^ ]+ once/);
    assert.match((await ui('nameTx', { action: 'renew', name: 'gifted1', powNonce: '9', from: me, network: 'testnet' })).error, /does not renew free/);
    assert.equal(relayCalls, r0, 'the relay was not asked');
    // Keep forever: exactly the fee, once, from the account
    const q = await ui('nameTx', { action: 'permanent', name: 'gifted1', from: me, network: 'testnet' });
    assert.equal(q.ok, true, q.error);
    assert.equal(q.price, '1000');
    assert.match((await ui('nameTx', { action: 'permanent', name: 'gifted1', price: '0', maxFee: q.maxFee, from: me, network: 'testnet', sign: true })).error, /price is now 1000/);
    const s1 = await ui('nameTx', { action: 'permanent', name: 'gifted1', price: '1000', maxFee: q.maxFee, from: me, network: 'testnet', sign: true });
    assert.equal(s1.ok, true, s1.error);
    const { t, d } = sentCall();
    assert.equal(d.functionName, 'makePermanent');
    assert.deepEqual(d.args, ['gifted1']);
    assert.equal(t.value, parseEther('1000'));
    assert.equal(chain.sent.length, n0 + 1);
    assert.match((await ui('nameTx', { action: 'permanent', name: 'gifted2', from: me, network: 'testnet' })).error, /ran out: in its grace period it cannot be kept forever/);
    assert.match((await ui('nameTx', { action: 'permanent', name: 'bought7', from: me, network: 'testnet' })).error, /already never expires/);
    // before 1.6.0 there is no makePermanent and every free name renews as before
    version = '1.5.0';
    assert.match((await ui('nameTx', { action: 'permanent', name: 'gifted1', from: me, network: 'testnet' })).error, /needs the names contract 1\.6/);
    const h5 = await ui('nameHeld');
    assert.equal(h5.v16, false);
    assert.deepEqual([h5.names.find((x) => x.name === 'gifted1').renews, h5.names.find((x) => x.name === 'gifted1').keep], [true, false]);
  } finally { version = '1.6.0'; received.clear(); if (before) extra.set(a, before); else extra.delete(a); }
  const p = src('popup.js');
  assert.match(p, /data-act="nm-keep" data-name="\$\{esc\(nm\.name\)\}" type="button"\$\{busy \? ' disabled' : ''\} title="Keep forever: \$\{esc\(coinsOf\(h\.fee, h\.symbol\)\)\} once">Keep forever<\/button>/, 'the button: Keep forever; its line gives the fee, once');
  assert.match(p, /const keep = nm\.keep \?/, 'shown only where the background says so');
  assert.match(p, /q\.action === 'permanent' \? html`Keep <b>/, 'the fee is shown before anything is sent');
});

test('names 1.6.0 (background): RemintSameBlock answered once is asked again from the next block; other errors are not', async () => {
  assert.match(REMINT_SAME_BLOCK, /^0x[0-9a-f]{8}$/);
  assert.equal(isRemintSameBlock({ message: 'x', cause: { message: 'execution reverted', data: REMINT_SAME_BLOCK } }), true);
  assert.equal(isRemintSameBlock({ message: 'execution reverted', cause: { data: '0x12345678' } }), false);
  const prev = chain.answer;
  // after the refused call the chain moves on: every read of the block number is a block later
  let estimates = 0, block = 0x10, moving = false, fail = false, other = false, remints = 0;
  chain.answer = (m) => {
    if (m.method === 'eth_blockNumber') { if (moving) block++; return '0x' + block.toString(16); }
    if (m.method === 'eth_estimateGas') {
      estimates++;
      if (other) return { error: { code: 3, message: 'execution reverted', data: '0x12345678' } };
      if (fail) { fail = false; moving = true; remints++; return { error: { code: 3, message: 'execution reverted', data: REMINT_SAME_BLOCK } }; }
    }
    return prev(m);
  };
  try {
    const base = await ui('nameTx', { action: 'commit', name: 'again07', from: me, network: 'testnet' });
    assert.equal(base.ok, true, base.error);
    const per = estimates;
    estimates = 0; fail = true;
    const t0 = Date.now();
    const q = await ui('nameTx', { action: 'commit', name: 'again07', from: me, network: 'testnet' });
    assert.equal(q.ok, true, q.error);
    assert.equal(remints, 1);
    assert.equal(estimates, per + 1, 'asked once more, from the next block');
    assert.ok(Date.now() - t0 < 14000, 'it waited for the next block, not for the time limit');
    estimates = 0; other = true;
    const e = await ui('nameTx', { action: 'commit', name: 'again07', from: me, network: 'testnet' });
    assert.equal(e.ok, undefined);
    assert.ok(e.error);
    assert.equal(estimates, 1, 'another revert is not asked again');
    assert.equal(remints, 1);
  } finally { chain.answer = prev; }
  assert.match(src('background.js'), /!\/still too new\|RemintSameBlock\|same block\/\.test/, 'the relay registration is tried again on it too');
});

// ---- internal review round 3 (23 Dec 2026): NR3-02, NR3-03, NR3-05, NR3-06 ----
test('names (review NR3-02/03): cancel unused signatures and the 1.5.0 texts only where the contract is 1.5.0', async () => {
  assert.equal(namesV15('1.5.0'), true); assert.equal(namesV15('1.10.2'), true); assert.equal(namesV15('2.0.0'), true);
  assert.equal(namesV15('1.4.0'), false); assert.equal(namesV15(''), false); assert.equal(namesV15(undefined), false);
  try {
    version = '1.4.0';
    const h = await ui('nameHeld');
    assert.equal(h.on, true, h.error);
    assert.equal(h.version, '1.4.0');
    assert.equal(h.v15, false, 'Testnet 1.4.0: no cancel button, no 1.5.0 price text');
    const n0 = chain.sent.length;
    const q = await ui('nameTx', { action: 'cancel', from: me, network: 'testnet' });
    assert.match(q.error, /needs the names contract 1\.5/);
    assert.match((await ui('nameTx', { action: 'cancel', price: '0', maxFee: '1', from: me, network: 'testnet', sign: true })).error, /needs the names contract 1\.5/);
    assert.equal(chain.sent.length, n0, 'nothing was sent');
    version = '1.6.0';
    const h5 = await ui('nameHeld');
    assert.equal(h5.v15, true);
    assert.equal(h5.v16, true);
  } finally { version = '1.6.0'; }
  const p = src('popup.js');
  assert.match(p, /\$\{h\.v15 \? html`<button class="link small" data-act="nm-sigs"/, 'the button shows only on 1.5.0');
  assert.match(p, /if \(act === 'nm-sigs'\) \{\s+\/\/[^\n]*\n\s+if \(!h \|\| !h\.v15\) return;/, 'and the action runs only there');
  assert.match(p, /const price = h\.v15 \? `Once a name is primary, a further name costs/, 'the 1.5.0 price rule only on 1.5.0');
  assert.match(p, /: Number\(h\.registrationFee\) > 0 \? `A further name costs/, 'on 1.4.0 what the contract asks now');
  assert.match(p, /: h\.v15 \? 'This account has no primary name in use\. Received names do not become primary on their own/);
});

test('names (review NR3-05): the contract version cannot be read: nothing is signed or sent', async () => {
  const a = me.toLowerCase(), h0 = held.get(a), x0 = extra.get(a);
  try {
    held.delete(a); extra.delete(a);
    assert.equal((await ui('nameCommit', { name: 'noverz7', from: me, network: 'testnet' })).ok, true);
    version = null;
    const r0 = relayCalls;
    const r = await ui('nameAct', { action: 'register', name: 'noverz7', powNonce: '1', from: me, network: 'testnet' });
    assert.match(r.error, /^Could not read the names contract; try again\. Nothing was signed\./);
    assert.equal(relayCalls, r0, 'nothing went to the relay');
    const n0 = chain.sent.length;
    assert.match((await ui('nameTx', { action: 'cancel', from: me, network: 'testnet' })).error, /^Could not read the names contract; try again\. Nothing was sent\./);
    assert.equal(chain.sent.length, n0);
    assert.equal((await ui('nameHeld')).v15, false, 'the Names screen then offers no cancel');
    // read again: the same reservation registers
    version = '1.6.0';
    const ok = await ui('nameAct', { action: 'register', name: 'noverz7', powNonce: '1', from: me, network: 'testnet' });
    assert.equal(ok.ok, true, ok.error);
  } finally { version = '1.6.0'; held.delete(a); if (h0) held.set(a, h0); if (x0) extra.set(a, x0); }
});

test('names (review NR3-06): at most RELAY_TRIES requests to the relay for a registration that stays too new', async () => {
  assert.equal(RELAY_TRIES, 3);
  const a = me.toLowerCase(), h0 = held.get(a), x0 = extra.get(a);
  try {
    held.delete(a); extra.delete(a);
    assert.equal((await ui('nameCommit', { name: 'toonew7', from: me, network: 'testnet' })).ok, true);
    tooNewAlways = true;
    const r0 = relayCalls;
    const r = await ui('nameAct', { action: 'register', name: 'toonew7', powNonce: '1', from: me, network: 'testnet' });
    assert.match(r.error, /still too new/);
    assert.equal(relayCalls - r0, RELAY_TRIES, 'three requests, not eleven');
  } finally { tooNewAlways = false; held.delete(a); if (h0) held.set(a, h0); if (x0) extra.set(a, x0); }
  const bg = src('background.js');
  assert.match(bg, /const ready = rc\.blockNumber \+ BigInt\(COMMIT_BLOCKS\) \+ 1n;/, 'the wallet waits a block past the reservation before the first request');
  assert.match(bg, /i >= RELAY_TRIES/);
});
