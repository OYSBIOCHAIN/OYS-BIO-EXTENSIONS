// Hybrid signatures (ECDSA + ML-DSA-44) in the wallet (0.10.15): the texts of section 8.9 of docs/hybrid-pq-accounts.md,
// the decisions, the runtime gate (listed network + pinned genesis + oys_pqAccount active: true) on the Testnet and the
// Mainnet, the service keys that never enrol, Names from the account itself, and the background end to end.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { keccak256, parseEther, hashTypedData, decodeFunctionData, encodeFunctionResult, recoverTypedDataAddress, toHex, getAddress } from 'viem';
import { load, ui, page, L, S, toTabs, chain, RPC, sleep, server } from './fake-chrome.mjs';
import { NETWORKS as PRIVATE_NETS } from '../src/core/private-tx-core.js';
import { PQ_NETWORKS, pqOn, pqGateOpen, PQ_LABEL, PQ_DETAIL, PQ_NEVER_ENROL, NEVER_ENROL_TEXT, neverEnrol, pqKeyCache, readPQAccount, pqView, enrolProblem, mustRefuseSignature, roundGas, about, enrolText, enrolReady, rotateText, refusalText, safeText, statusLine, CLOSED_TEXT, IMPORTED_TEXT, typedDecision, keyVersionOf, SAFE_ABI } from '../src/core/pq-account.js';
import { pqKey, ecdsaKey, addressOf, parsePQTx, pqVerify } from '../src/core/pqtx.js';
import { PQ_NAMES_RELAY_TEXT, NAMES_RELEASE_ABI } from '../src/core/pq-names.js';
import { NAMES_READ_ABI, NAMES_WRITE_ABI } from '../src/core/names-net.js';
import { balanceTyped } from '../src/core/private-guard.js';
import { sitePoolUnlockOnly } from '../src/core/own-keys.js';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });

const PHRASE = 'test test test test test test test test test test test junk';
const G = PQ_NETWORKS.testnet.genesis;
const TESTNET = { key: 'testnet', id: 69798, short: 'OysBio Testnet', symbol: 'tOYS', name: 'OysBio Chain Testnet' };
const ME = addressOf(ecdsaKey(PHRASE, 0));
const K1 = pqKey(PHRASE, 69798, G, 0, 1);
const K2 = pqKey(PHRASE, 69798, G, 0, 2);
const enrolledRaw = (key = K1, extra = {}) => ({ address: ME, active: true, forkBlock: '0x64', enrolOpen: true, enrolCloseBlock: null, enrolled: true, keyHash: keccak256(key.publicKey), sinceBlock: '0x7b', publicKey: toHex(key.publicKey), blockNumber: '0x200', ...extra });
const openRaw = (extra = {}) => ({ address: ME, active: true, forkBlock: '0x64', enrolOpen: true, enrolCloseBlock: null, enrolled: false, keyHash: null, sinceBlock: null, publicKey: '0x', blockNumber: '0x200', ...extra });
const MAINNET = { key: 'mainnet', id: 69797, short: 'OysBio Mainnet', symbol: 'OYS', name: 'OysBio Chain' };
const GM = PQ_NETWORKS.mainnet.genesis;
const K1M = pqKey(PHRASE, 69797, GM, 0, 1);
// the second account of the phrase plays a service key in the background under test (added to the Testnet list below)
const SERVICE = addressOf(ecdsaKey(PHRASE, 1));
const receipt = (hash, blockNumber) => ({ transactionHash: hash, transactionIndex: '0x0', blockHash: '0x' + '1'.repeat(64), blockNumber, from: ME, to: null, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' });

// ---- the background (every build carries the gated code; set up before any test is declared) ----
// node.net: which network the fake RPC is (Testnet by default); mgen / mactive: the Mainnet genesis it reports and its fork
const node = { pq: new Map(), pqM: new Map(), method: true, enrolOpen: true, est: [], net: 'testnet', mgen: GM, mactive: true, receipts: false };
const enrolledMap = () => (node.net === 'mainnet' ? node.pqM : node.pq);
chain.answer = (m) => {
  if (m.method === 'eth_chainId') return node.net === 'mainnet' ? '0x110a5' : '0x110a6';
  if (m.method === 'eth_getBlockByNumber' && m.params[0] === '0x0') return { number: '0x0', hash: node.net === 'mainnet' ? node.mgen : G };
  if (m.method === 'oys_pqAccount') {
    if (!node.method) return { error: { code: -32601, message: 'the method oys_pqAccount does not exist/is not available' } };
    const a = getAddress(m.params[0]);
    const k = enrolledMap().get(a);
    const extra = { address: a, enrolOpen: node.enrolOpen, ...(node.net === 'mainnet' ? { active: node.mactive, forkBlock: toHex(840000) } : {}) };
    return k ? enrolledRaw(k, extra) : openRaw(extra);
  }
  if (m.method === 'eth_estimateGas') {
    node.est.push(m.params[0]);
    const p = m.params[0];
    if (p.pqNewPublicKey) return toHex(995000);
    if (p.pqPublicKey) return toHex(948312);
    return toHex(enrolledMap().has(getAddress(p.from)) ? 21000 + 46720 : 21000);
  }
  if (m.method === 'eth_getTransactionReceipt' && node.receipts) return receipt(m.params[0], '0xe');
  return undefined;
};
const asService = { name: 'service-key', setup(b) { b.onLoad({ filter: /pq-account\.js$/ }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8').replace('testnet: lower([', `testnet: lower(['${SERVICE}', `).replace('const stats = { seeds: 0, keys: 0 };', 'const stats = { seeds: 0, keys: 0 }; globalThis.__pqSizes = () => ({ seeds: seeds.size, keys: keys.size });'), loader: 'js' })); } };
await load('background.js', 'bg-pq.mjs', [asService]);
await ui('create', { password: 'a-long-password-1', mnemonic: PHRASE });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
await ui('setNetwork', { key: 'testnet' });
const SITE = 'https://shop.example';
const pend = async () => Object.entries((await S.get('pending')).pending || {});
const answers = (id) => toTabs.filter((x) => x.m.id === id && x.m.type === 'oys-rpc-result').map((x) => x.m);
const clean = async () => { for (const [id] of await pend()) await ui('resolve', { id, approve: false }); chain.sent.length = 0; toTabs.length = 0; node.est.length = 0; };
await page('c1', 'eth_requestAccounts', []);
await ui('resolve', { id: (await pend())[0][0], approve: true });

// ---- the module ----
test('listed networks: the OysBio Testnet and the OysBio Mainnet, each with its own chain id', () => {
  assert.equal(pqOn(TESTNET), true);
  assert.equal(pqOn(MAINNET), true);
  assert.equal(pqOn({ key: 'testnet', id: 1 }), false, 'a custom RPC with another chain id');
  assert.equal(pqOn({ key: 'mainnet', id: 69798 }), false, 'the Testnet id under the Mainnet key');
  assert.equal(pqOn({ key: 'constructor', id: 69798 }), false);
  assert.equal(pqOn({ key: 'bsc', id: 56 }), false);
  assert.equal(pqOn(null), false);
  assert.equal(pqOn(true), false, 'the old lab flag means nothing now');
});

test('the runtime gate: pinned genesis and active: true, on both networks; anything else shows nothing', () => {
  const on = { active: true }, off = { active: false };
  for (const [n, g] of [[TESTNET, G], [MAINNET, GM]]) {
    assert.equal(pqGateOpen(n, g, on), true, n.key);
    assert.equal(pqGateOpen(n, g.toUpperCase().replace('0X', '0x'), on), true, `${n.key}: hex digits in capitals`);
    assert.equal(pqGateOpen(n, g, off), false, `${n.key}: the fork is not active yet`);
    assert.equal(pqGateOpen(n, g, null), false, `${n.key}: no answer`);
    assert.equal(pqGateOpen(n, g, { active: 'true' }), false, `${n.key}: only the boolean true`);
    assert.equal(pqGateOpen(n, '0x' + '1'.repeat(64), on), false, `${n.key}: another genesis (a restarted network)`);
    assert.equal(pqGateOpen(n, undefined, on), false, `${n.key}: the genesis was not read`);
  }
  assert.equal(pqGateOpen(MAINNET, G, on), false, 'the Testnet genesis on the Mainnet');
  assert.equal(pqGateOpen({ key: 'mainnet', id: 1 }, GM, on), false, 'another chain id');
  assert.equal(PQ_NETWORKS.mainnet.genesis, '0x0c2a77053c33b3b796c15daf41232c6065b76aafc775231058f3d7b80396c441');
  assert.equal(PQ_NETWORKS.testnet.genesis, '0x43c1d2bf71ef87c4b8232bb3739f829d53760498ef398d911c386abcc624aa45');
  assert.deepEqual([PQ_LABEL, PQ_DETAIL], ['Protected by two keys', 'hybrid signatures (ECDSA + ML-DSA-44)']);
});

test('service keys of OysBio never enrol: Safe owners, co-signers, attestors, bridge validators, relayers, deployers', () => {
  const main = ['0x0aeF842C33c05be018E0FD2a491eA4867Be9044d', '0x840d9F4AdaaBe24c2939FfEDDD4579d827D5c74e', '0x437f39178C2a25420a4B47cAF1607FFA8b612990', '0xCf851F338BC23D04A99Ac57436cE1CDD81D748A0', '0x389b73704898c55d535e8c897e47b2977c36b967', '0x7C2036F5F24Ed64Aff143D1800F394C087A89aB3', '0xa0B4FF3f9b4aD40B5bce8E9CEFA7adc9623651A9', '0xC27778155C0F0bfC075ab5Fd3022D8f5CC3c53FF'];
  for (const a of main) {
    assert.equal(neverEnrol(MAINNET, a), true, a);
    assert.equal(neverEnrol(MAINNET, a.toLowerCase()), true, `${a} in small letters`);
  }
  for (const a of ['0x23D53c6997AD9710d84e8214e6CcA4344b80813A', '0x3470dC858726b84A2e22710E1D042BDE3E03514b', '0x306f92ce45fbbfF26EBadea97fCa1634A7972e0e', '0x764041203Dd122d7236d958F44Aa0A89f5464d31']) assert.equal(neverEnrol(TESTNET, a), true, a);
  assert.equal(PQ_NEVER_ENROL.mainnet.size, 22);
  assert.equal(PQ_NEVER_ENROL.testnet.size, 20);
  // the attestors of private transactions on both networks (core/private-tx-core.js) sign with ECDSA only
  for (const id of [69797, 69798]) for (const a of PRIVATE_NETS[id].attestors) assert.equal(neverEnrol(id === 69797 ? MAINNET : TESTNET, a), true, `attestor ${a} (${id})`);
  for (const list of Object.values(PQ_NEVER_ENROL)) for (const a of list) assert.match(a, /^0x[0-9a-f]{40}$/);
  assert.equal(neverEnrol(MAINNET, ME), false, 'an ordinary account');
  assert.equal(neverEnrol(TESTNET, main[0]), false, 'each network has its own list');
  assert.equal(neverEnrol({ key: 'bsc', id: 56 }, main[0]), false);
  assert.equal(neverEnrol(MAINNET, 'nope'), false);
  assert.match(NEVER_ENROL_TEXT, /^This address is a service key of OysBio \(a Safe owner, a co-signer, an attestor, a bridge validator, a relayer or a deployer\)\./);
});

test('the keys made from the phrase are kept per unlock: a second send makes none again', () => {
  const c = pqKeyCache(4);
  const a = c.key(PHRASE, 69798, G, 0, 1);
  const made = c.stats.keys;
  assert.equal(toHex(a.publicKey), toHex(K1.publicKey));
  assert.equal(c.key(PHRASE, 69798, G, 0, 1), a, 'the same key object');
  assert.equal(c.stats.keys, made, 'not made again');
  assert.equal(c.stats.seeds, 1, 'the phrase was stretched once');
  assert.equal(c.versionOf({ mnemonic: PHRASE, chainId: 69798, genesis: G, index: 0, keyHash: keccak256(K1.publicKey) }), 1);
  c.clear();
  assert.equal(c.size(), 0);
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  assert.match(bg, /async function lock\(\) \{[^}]*pqKeys\.clear\(\)/, 'locking the wallet forgets the keys');
});

test('E1 (audit 25 Dec 2026): "Erase this wallet" forgets the hybrid keys of the erased phrases, as locking does', () => {
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  const start = bg.indexOf('  async reset({ confirm }) {');
  assert.ok(start > 0, 'the reset action is found');
  const reset = bg.slice(start, bg.indexOf('\n  },\n', start));
  assert.match(reset, /await S\.clear\(\);[^]*pqKeys\.clear\(\);/, 'the seeds and ML-DSA keys go with the session');
  assert.match(reset, /pqCache\.clear\(\);/, 'the hybrid-account answers of the erased addresses go too');
  assert.match(reset, /ownVaults = \{ key: '', map: null \};/, 'and the vault addresses made from the erased phrases');
});

test('continuous audit 25 Dec 2026, round 2: "Erase this wallet" clears the storage inside the activity queue, so a receipt look cannot write the erased entries back', () => {
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  const start = bg.indexOf('  async reset({ confirm }) {');
  assert.ok(start > 0, 'the reset action is found');
  const reset = bg.slice(start, bg.indexOf('\n  },\n', start));
  assert.match(reset, /await quantumLocked\(\(\) => activityTurn\(async \(\) => \{[^]*await L\.clear\(\);[^]*\}\)\);/, 'the storage is cleared inside one activity turn');
  // every write of the activity list goes through the same queue
  const writes = bg.match(/L\.set\(\{ activity:/g) || [];
  assert.equal(writes.length, 2, 'two writers of the activity list: recordActivity and the receipt look');
  assert.match(bg, /function recordActivity\(entry\) \{\s+return activityTurn\(/, 'recordActivity writes in a turn');
  assert.match(bg, /if \(changes\.size\) await activityTurn\(async \(\) => L\.set\(\{ activity: withChanges\(\(await local\(\)\)\.activity, changes\) \}\)\);/, 'the receipt look writes in a turn and reads the list again inside it');
  // nothing that holds an activity turn waits for quantumLocked (no deadlock): the turn inside reset does not call it
  const turn = reset.slice(reset.indexOf('activityTurn(async () => {'), reset.lastIndexOf('}));'));
  assert.ok(turn.length > 0, 'the turn of reset is found');
  assert.doesNotMatch(turn, /quantumLocked\(/, 'the turn of reset does not wait for quantumLocked');
});

test('the private pool unlock: only the request the wallet accepts for everyone, from app.oys.bio, word for word', () => {
  const ok = balanceTyped(69798);
  assert.ok(ok, 'the Testnet pool has a pinned entrypoint');
  assert.equal(sitePoolUnlockOnly(ok, 'https://app.oys.bio'), true);
  assert.equal(sitePoolUnlockOnly(ok, 'https://shop.example'), false);
  assert.equal(sitePoolUnlockOnly(ok, 'https://explorer.oys.bio'), false, 'the wallet takes the unlock from app.oys.bio only');
  assert.equal(sitePoolUnlockOnly({ ...ok, message: { ...ok.message, warning: 'Sign this.' } }, 'https://app.oys.bio'), false, 'a changed text');
  assert.equal(sitePoolUnlockOnly({ ...ok, message: { ...ok.message, entrypoint: '0x' + '12'.repeat(20) } }, 'https://app.oys.bio'), false, 'another entrypoint');
  assert.equal(sitePoolUnlockOnly({ ...ok, domain: { ...ok.domain, chainId: 69797 } }, 'https://app.oys.bio'), false, 'another network');
  assert.equal(sitePoolUnlockOnly({ types: { Permit: [{ name: 'owner', type: 'address' }] }, primaryType: 'Permit', domain: { name: 'Token', chainId: 69798 }, message: { owner: ME } }, 'https://app.oys.bio'), false, 'a permit');
  assert.equal(sitePoolUnlockOnly(null, 'https://app.oys.bio'), false);
});

test('an answer of oys_pqAccount is checked before anything is shown', () => {
  const r = readPQAccount(enrolledRaw(), ME);
  assert.equal(r.enrolled, true);
  assert.equal(r.sinceBlock, 123n);
  assert.equal(r.keyHash, keccak256(K1.publicKey));
  assert.throws(() => readPQAccount(enrolledRaw(K1, { keyHash: keccak256(K2.publicKey) }), ME), /does not match/);
  assert.throws(() => readPQAccount(enrolledRaw(K1, { publicKey: '0x1234' }), ME), /1,312-byte/);
  assert.throws(() => readPQAccount(enrolledRaw(K1, { keyHash: null }), ME), /key hash/);
  assert.throws(() => readPQAccount(openRaw(), '0x00000000000000000000000000000000000000aa'), /another address/);
  assert.throws(() => readPQAccount(openRaw({ enrolCloseBlock: 'soon' }), ME), /not a number/);
  const o = readPQAccount(openRaw({ enrolOpen: false, enrolCloseBlock: '0x3e8' }), ME);
  assert.deepEqual([o.enrolled, o.enrolOpen, o.enrolCloseBlock, o.publicKey], [false, false, 1000n, '0x']);
});

test('what the wallet shows for each answer and account', () => {
  const hd = { type: 'hd' }, key = { type: 'key' };
  assert.equal(pqView(null, hd), 'hidden');
  assert.equal(pqView(readPQAccount(openRaw({ active: false }), ME), hd), 'hidden');
  assert.equal(pqView(readPQAccount(openRaw(), ME), hd), 'offer');
  assert.equal(pqView(readPQAccount(openRaw(), ME), key), 'imported', 'a private-key account cannot enrol');
  assert.equal(pqView(readPQAccount(openRaw({ enrolOpen: false }), ME), hd), 'closed');
  assert.equal(pqView(readPQAccount(enrolledRaw(K1, { enrolOpen: false }), ME), hd), 'hybrid', 'an enrolled address keeps working when enrolment closes');
  assert.equal(enrolProblem(key), IMPORTED_TEXT);
  assert.equal(enrolProblem(hd), null);
  assert.equal(mustRefuseSignature(readPQAccount(enrolledRaw(), ME)), true);
  assert.equal(mustRefuseSignature(readPQAccount(openRaw(), ME)), false);
  assert.equal(mustRefuseSignature(null), false);
});

test('the texts are those of section 8.9, word for word', () => {
  const t = enrolText({ network: TESTNET, gas: 948312n, price: 10n ** 9n });
  assert.equal(t.title, 'Hybrid signatures for this address');
  assert.equal(t.intro, 'From now on, every transaction from this address carries two signatures: the usual one (ECDSA) and a post-quantum one (ML-DSA-44). The network refuses any transaction from this address that does not carry both.');
  assert.deepEqual(t.bullets.map(([b]) => b), ['Only the OysBio Wallet can send from this address afterwards.', 'Your recovery phrase holds both keys.', 'Off-chain signatures stop working.', 'Safe owners:', 'This cannot be turned off.', 'This network only.', 'Private balances:', 'Never enrol a service key.']);
  assert.equal(t.bullets[6][1], 'the Private page inside the wallet keeps opening your private balances after enrolment. Sites get only the key texts and the private pool unlock signed, never a claim or an order. To be safe, take out private pool and private transaction balances before you turn this on.');
  assert.equal(t.bullets[7][1], 'Do not turn this on for an address that is a Safe owner key, a validator key, a relayer key or an attestor key. The software that signs with those keys signs with ECDSA only, so it would stop working.');
  assert.equal(t.bullets[5][1], 'Enrolment applies on OysBio Testnet only. Other networks are not affected.');
  assert.equal(t.fee, 'Network fee: about 0.00095 tOYS (enrolment uses about 950,000 gas, because the network stores your 1,312-byte post-quantum key). Later transactions from this address use about 46,500 gas more than a plain transfer (about 0.000068 tOYS for a transfer).');
  assert.deepEqual(t.checks, ['I have a backup of my recovery phrase.', 'I understand that only the OysBio Wallet can send from this address afterwards.']);
  assert.deepEqual([t.yes, t.no], ['Turn on hybrid signatures', 'Not now']);
  const r = rotateText({ network: TESTNET, version: 2, gas: 995000n, price: 10n ** 9n });
  assert.equal(r.body, 'The wallet moves this address to a new ML-DSA-44 key (key version 2), made from your recovery phrase. Both the current and the new key sign this change. Use it if you think the current post-quantum key was exposed.');
  assert.equal(r.fee, 'Network fee: about 0.001 tOYS (about 995,000 gas).');
  assert.deepEqual([r.yes, r.no], ['Change key', 'Cancel']);
  assert.equal(statusLine(123n), 'Hybrid signatures (ECDSA + ML-DSA-44) since block 123');
  assert.equal(CLOSED_TEXT, 'Hybrid enrolment is closed on this network. Accounts that already use hybrid signatures keep working, and they can still change their key.');
  const x = refusalText('shop.example');
  assert.equal(x.title, 'Signature refused');
  assert.equal(x.body, 'This address uses hybrid signatures. shop.example asked for an off-chain signature (permit or signed approval). Contracts on this network do not accept ECDSA-only signatures from this address, so this signature could not be used, and signing it could mislead you. Nothing was signed.');
  assert.equal(x.hint, 'If the site offers a normal on-chain approval, use that instead.');
  const s = safeText({ network: TESTNET, fee: 67500n * 10n ** 9n });
  assert.equal(s.title, 'Approve this Safe transaction on chain');
  assert.match(s.body, /^This address uses hybrid signatures, so it cannot sign Safe transactions off chain\. Approve the transaction hash on chain instead\. The wallet sends approveHash from this address as a hybrid transaction \(network fee about 0\.000068 tOYS\)\. The other owners then execute the Safe transaction as usual\.$/);
  const all = JSON.stringify([t, r, x, s, CLOSED_TEXT, IMPORTED_TEXT, NEVER_ENROL_TEXT, PQ_NAMES_RELAY_TEXT, PQ_LABEL, PQ_DETAIL]);
  for (const bad of [/quantum-safe/i, /quantum safe/i, /protected forever/i, /immun/i, /draft/i, /\bNEAR\b/]) assert.doesNotMatch(all, bad);
});

test('numbers as the screens show them', () => {
  assert.deepEqual([roundGas(948312n), roundGas(995000n), roundGas(2499n), roundGas(1002600n)], ['950,000', '995,000', '0', '1,005,000']);
  assert.deepEqual([about(948312n * 10n ** 9n), about(995000n * 10n ** 9n), about(0n), about(10n ** 18n)], ['0.00095', '0.001', '0', '1']);
  assert.equal(enrolReady({ checks: [true, true], balance: 10n, maxFee: 10n }), true);
  assert.equal(enrolReady({ checks: [true, false], balance: 10n, maxFee: 1n }), false);
  assert.equal(enrolReady({ checks: [true, true], balance: 9n, maxFee: 10n }), false);
  assert.equal(enrolReady({ checks: ['yes', true], balance: 10n, maxFee: 1n }), false);
});

const SAFE = '0x00000000000000000000000000000000000005af';
const safeTyped = {
  types: { EIP712Domain: [{ name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], SafeTx: [{ name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' }, { name: 'operation', type: 'uint8' }, { name: 'safeTxGas', type: 'uint256' }, { name: 'baseGas', type: 'uint256' }, { name: 'gasPrice', type: 'uint256' }, { name: 'gasToken', type: 'address' }, { name: 'refundReceiver', type: 'address' }, { name: 'nonce', type: 'uint256' }] },
  primaryType: 'SafeTx',
  domain: { chainId: 69798, verifyingContract: SAFE },
  message: { to: '0x00000000000000000000000000000000000000aa', value: '1', data: '0x', operation: 0, safeTxGas: '0', baseGas: '0', gasPrice: '0', gasToken: '0x0000000000000000000000000000000000000000', refundReceiver: '0x0000000000000000000000000000000000000000', nonce: '3' },
};
const permitTyped = {
  types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }], Permit: [{ name: 'owner', type: 'address' }, { name: 'spender', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint256' }] },
  primaryType: 'Permit',
  domain: { name: 'Token', chainId: 69798, verifyingContract: '0x00000000000000000000000000000000000000cc' },
  message: { owner: ME, spender: '0x00000000000000000000000000000000000000dd', value: '1000', nonce: '0', deadline: '9999999999' },
};

test('a Safe transaction becomes approveHash of its hash; any other typed data is refused', () => {
  const d = typedDecision(safeTyped);
  const { EIP712Domain, ...types } = safeTyped.types;
  const want = hashTypedData({ domain: safeTyped.domain, types, primaryType: 'SafeTx', message: safeTyped.message });
  assert.equal(d.kind, 'safe');
  assert.equal(d.safe, getAddress(SAFE));
  assert.equal(d.safeTxHash, want);
  assert.deepEqual(decodeFunctionData({ abi: SAFE_ABI, data: d.data }).args, [want]);
  assert.deepEqual(typedDecision(permitTyped), { kind: 'refuse' });
  assert.deepEqual(typedDecision({ ...safeTyped, domain: { chainId: 1 } }), { kind: 'refuse' }, 'no verifying contract: nothing to approve');
});

test('the key version of an enrolled address is found from the phrase; a foreign key is not', () => {
  assert.equal(keyVersionOf({ mnemonic: PHRASE, chainId: 69798, genesis: G, index: 0, keyHash: keccak256(K1.publicKey) }), 1);
  assert.equal(keyVersionOf({ mnemonic: PHRASE, chainId: 69798, genesis: G, index: 0, keyHash: keccak256(K2.publicKey) }), 2);
  assert.equal(keyVersionOf({ mnemonic: PHRASE, chainId: 69798, genesis: G, index: 1, keyHash: keccak256(K1.publicKey) }), 0, 'another account');
  assert.equal(keyVersionOf({ mnemonic: PHRASE, chainId: 69798, genesis: G, index: 0, keyHash: '0x' + '0'.repeat(63) + '1', max: 3 }), 0);
});


test('a node without hybrid accounts: nothing is shown and requests go as usual', async () => {
  await clean();
  node.method = false;
  const r = await ui('pqInfo');
  assert.equal(r.view, 'hidden');
  await page('s0', 'personal_sign', ['0x68656c6c6f', ME]);
  const [[, p]] = await pend();
  assert.equal(p.kind, 'sign');
  node.method = true;
});

test('enrolment: refused without both boxes, then one type 0x50 transaction carrying the version-1 key', async () => {
  await clean();
  const r = await ui('pqInfo');
  assert.equal(r.view, 'offer');
  assert.equal(r.enrol.title, 'Hybrid signatures for this address');
  // the fee is the node estimate times the fee per gas the wallet would set (1 gwei base fee here: maxFeePerGas 2 x base + tip)
  assert.equal(BigInt(r.maxFeeWei) % 948312n, 0n, 'the fee is gas x price of the node estimate');
  assert.ok(r.enrol.fee.startsWith(`Network fee: about ${about(BigInt(r.maxFeeWei))} tOYS (enrolment uses about 950,000 gas, because`), r.enrol.fee);
  assert.equal(r.enough, true);
  assert.equal(node.est.at(-1).pqPublicKey, toHex(K1.publicKey), 'the estimate carries the key');
  const no = await ui('pqEnrol', { network: 'testnet', maxFee: r.maxFee, checks: [true, false], from: ME });
  assert.match(no.error, /Tick both boxes/);
  assert.equal(chain.sent.length, 0);
  const wrongNet = await ui('pqEnrol', { network: 'mainnet', maxFee: r.maxFee, checks: [true, true], from: ME });
  assert.ok(wrongNet.error, 'the network reviewed must be the one in use');
  const ok = await ui('pqEnrol', { network: 'testnet', maxFee: r.maxFee, checks: [true, true], from: ME });
  assert.ok(ok.hash, JSON.stringify(ok));
  assert.equal(chain.sent.length, 1);
  const tx = parsePQTx(chain.sent[0]);
  assert.equal(tx.from, ME);
  assert.equal(tx.pqValid, true);
  assert.equal(tx.hash, ok.hash);
  assert.equal(tx.tx.pqPublicKey, toHex(K1.publicKey));
  assert.equal(tx.tx.to, ME);
  assert.equal(tx.tx.value, 0n);
  assert.equal(tx.tx.chainId, 69798n);
  assert.equal(tx.tx.gas, 948312n);
  node.pq.set(ME, K1);
});

test('enrolled: status line, rotation to key version 2 signed by both keys', async () => {
  await clean();
  const r = await ui('pqInfo');
  assert.equal(r.view, 'hybrid');
  assert.equal(r.status, 'Hybrid signatures (ECDSA + ML-DSA-44) since block 123');
  assert.equal(r.closed, null);
  assert.match(r.rotate.body, /key version 2/);
  assert.equal(r.rotate.fee, `Network fee: about ${about(parseEther(r.maxFee))} tOYS (about 995,000 gas).`);
  assert.equal(parseEther(r.maxFee) % 995000n, 0n, 'the fee is gas x price of the node estimate');
  const again = await ui('pqEnrol', { network: 'testnet', maxFee: '1', checks: [true, true], from: ME });
  assert.match(again.error, /already uses hybrid signatures/);
  const ok = await ui('pqRotate', { network: 'testnet', maxFee: r.maxFee, from: ME });
  assert.ok(ok.hash, JSON.stringify(ok));
  const tx = parsePQTx(chain.sent[0], { verify: false });
  assert.equal(tx.tx.pqPublicKey, '0x');
  assert.equal(tx.tx.pqNewPublicKey, toHex(K2.publicKey));
  assert.equal(pqVerify(tx.tx, K1.publicKey), true, 'the current key and the new key both sign');
});

test('enrolled: a payment a site asks for goes out as type 0x50 with the enrolled key', async () => {
  await clean();
  await page('pay1', 'eth_sendTransaction', [{ from: ME, to: '0x00000000000000000000000000000000000000aa', value: '0x1' }], { origin: SITE });
  const [[id]] = await pend();
  const pv = await ui('preview', { id });
  await ui('resolve', { id, approve: true, maxFee: pv.quote.maxFee });
  assert.equal(chain.sent.length, 1, JSON.stringify(answers('pay1')));
  const tx = parsePQTx(chain.sent[0], { verify: false });
  assert.equal(tx.from, ME);
  assert.equal(tx.tx.pqPublicKey, '0x', 'the key is not sent again');
  assert.equal(pqVerify(tx.tx, K1.publicKey), true);
  assert.equal(tx.tx.gas, 21000n + 46720n, 'the estimate of the node, with the ML-DSA-44 charge');
});

test('enrolled: a site that sets the gas of a plain transaction pays the ML-DSA-44 charge on top (46,720)', async () => {
  await clean();
  await page('gas1', 'eth_sendTransaction', [{ from: ME, to: '0x00000000000000000000000000000000000000aa', value: '0x1', gas: '0x5208' }], { origin: SITE });
  const [[id]] = await pend();
  const pv = await ui('preview', { id });
  assert.equal(pv.quote.gas, String(21000 + 46720), JSON.stringify(pv.quote));
  await ui('resolve', { id, approve: true, maxFee: pv.quote.maxFee });
  assert.equal(chain.sent.length, 1, JSON.stringify(answers('gas1')));
  const tx = parsePQTx(chain.sent[0], { verify: false });
  assert.equal(tx.tx.gas, 21000n + 46720n, 'the gas the site set, plus one ML-DSA-44 signature');
  assert.equal(pqVerify(tx.tx, K1.publicKey), true);
});

test('enrolled: app.oys.bio still gets the private pool unlock signed (a seed, no contract checks it); other sites do not', async () => {
  await clean();
  for (const origin of ['https://app.oys.bio', 'https://explorer-testnet.oys.bio']) {
    await page('c-' + origin, 'eth_requestAccounts', [], { origin });
    const c = (await pend()).find(([, x]) => x.kind === 'connect');
    if (c) await ui('resolve', { id: c[0], approve: true });
  }
  await clean();
  const typed = balanceTyped(69798);
  await page('pool-ok', 'eth_signTypedData_v4', [ME, JSON.stringify(typed)], { origin: 'https://app.oys.bio' });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['typed']);
  await ui('resolve', { id: list[0][0], approve: true });
  const [a] = answers('pool-ok');
  assert.ok(a.result, JSON.stringify(a));
  const { EIP712Domain, ...types } = typed.types;
  assert.equal(await recoverTypedDataAddress({ domain: typed.domain, types, primaryType: typed.primaryType, message: typed.message, signature: a.result }), ME, 'an ECDSA signature of the account itself: the same keys as before the enrolment');
  await clean();
  await page('pool-exp', 'eth_signTypedData_v4', [ME, JSON.stringify(typed)], { origin: 'https://explorer-testnet.oys.bio' });
  await page('pool-bad', 'eth_signTypedData_v4', [ME, JSON.stringify({ ...typed, message: { ...typed.message, warning: 'Sign this.' } })], { origin: 'https://app.oys.bio' });
  assert.deepEqual((await pend()).map(([, p]) => p.kind), ['pqRefused', 'pqRefused']);
  assert.equal(chain.sent.length, 0);
});

test('enrolled: Names go from the account itself (no relay signature), as type 0x50 transactions', async () => {
  await clean();
  const relayed = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, o) => { if (/\/api\/names/.test(String(url))) relayed.push(String(url)); return realFetch(url, o); };
  const prevCall = chain.call;
  chain.call = (c) => {
    try {
      const { functionName } = decodeFunctionData({ abi: NAMES_READ_ABI, data: c.data });
      if (functionName === 'registrationFee' || functionName === 'expiryOf') return encodeFunctionResult({ abi: NAMES_READ_ABI, functionName, result: 0n });
    } catch { /* not a names read */ }
    return prevCall(c);
  };
  node.receipts = true;
  try {
    const held = await ui('nameHeld');
    if (held.on) assert.equal(held.direct, true, 'the popup takes the direct way');
    const c1 = await ui('nameCommit', { name: 'hybrid01', from: ME, network: 'testnet' });
    assert.equal(c1.error, PQ_NAMES_RELAY_TEXT);
    const a1 = await ui('nameAct', { action: 'register', name: 'hybrid01', powNonce: '7', from: ME, network: 'testnet' });
    assert.equal(a1.error, PQ_NAMES_RELAY_TEXT);
    assert.deepEqual(relayed, [], 'nothing went to the relay');
    assert.equal(chain.sent.length, 0);
    const send = async (args) => {
      const q = await ui('nameTx', { ...args, from: ME, network: 'testnet' });
      assert.ok(q.maxFee, JSON.stringify(q));
      assert.equal(q.direct, true);
      const r = await ui('nameTx', { ...args, from: ME, network: 'testnet', price: q.price, maxFee: q.maxFee, sign: true });
      assert.ok(r.hash, JSON.stringify(r));
      const tx = parsePQTx(chain.sent.at(-1), { verify: false });
      assert.equal(tx.from, ME);
      assert.equal(pqVerify(tx.tx, K1.publicKey), true, 'both signatures');
      return tx.tx;
    };
    const commit = await send({ action: 'commit', name: 'hybrid01' });
    assert.equal(decodeFunctionData({ abi: NAMES_WRITE_ABI, data: commit.data }).functionName, 'commit');
    const reg = await send({ action: 'register', name: 'hybrid01', powNonce: '7' });
    const d = decodeFunctionData({ abi: NAMES_WRITE_ABI, data: reg.data });
    assert.deepEqual([d.functionName, d.args[0], d.args[1]], ['register', 'hybrid01', 7n]);
    assert.equal(reg.value, 0n, 'the first name stays free (only the network fee)');
    const rel = await send({ action: 'release', name: 'hybrid01' });
    const r2 = decodeFunctionData({ abi: NAMES_RELEASE_ABI, data: rel.data });
    assert.deepEqual([r2.functionName, r2.args[0]], ['release', 'hybrid01']);
    assert.deepEqual(relayed, [], 'still nothing to the relay');
  } finally {
    globalThis.fetch = realFetch;
    chain.call = prevCall;
    node.receipts = false;
  }
});

test('enrolled: personal_sign and a permit are refused with "Signature refused"; nothing is signed', async () => {
  await clean();
  await page('ps', 'personal_sign', ['0x68656c6c6f', ME], { origin: SITE });
  await page('tp', 'eth_signTypedData_v4', [ME, JSON.stringify(permitTyped)], { origin: SITE });
  const list = await pend();
  assert.deepEqual(list.map(([, p]) => p.kind), ['pqRefused', 'pqRefused']);
  assert.equal(list[0][1].payload.text.title, 'Signature refused');
  assert.match(list[0][1].payload.text.body, /^This address uses hybrid signatures\. shop\.example asked for an off-chain signature/);
  for (const [id] of list) await ui('resolve', { id, approve: true }); // even a forged "approve" signs nothing
  for (const id of ['ps', 'tp']) {
    const [a] = answers(id);
    assert.equal(a.error.code, 4100);
    assert.equal(a.result, undefined);
  }
  assert.equal(chain.sent.length, 0);
});

test('enrolled: a Safe transaction is approved on chain with approveHash', async () => {
  await clean();
  await page('safe', 'eth_signTypedData_v4', [ME, JSON.stringify(safeTyped)], { origin: SITE });
  const [[id, p]] = await pend();
  assert.equal(p.kind, 'pqSafe');
  assert.equal(p.payload.text.title, 'Approve this Safe transaction on chain');
  assert.equal(p.payload.text.yes, 'Approve on chain');
  // the screen shows what the Safe transaction does, not only its hash
  assert.equal(String(p.payload.shown.to).toLowerCase(), String(safeTyped.message.to).toLowerCase());
  assert.equal(String(p.payload.shown.operation), String(safeTyped.message.operation));
  await ui('resolve', { id, approve: true, maxFee: p.payload.fee });
  const [a] = answers('safe');
  assert.equal(a.error.code, 4100);
  assert.match(a.error.message, /approveHash/);
  assert.equal(chain.sent.length, 1);
  const tx = parsePQTx(chain.sent[0], { verify: false });
  assert.equal(tx.tx.to, getAddress(SAFE));
  assert.deepEqual(decodeFunctionData({ abi: SAFE_ABI, data: tx.tx.data }).args, [p.payload.safeTxHash]);
  assert.equal(pqVerify(tx.tx, K1.publicKey), true);
});

test('enrolment closed: an enrolled address keeps working and sees the notice; others see the notice only', async () => {
  await clean();
  node.enrolOpen = false;
  const r = await ui('pqInfo');
  assert.equal(r.view, 'hybrid');
  assert.equal(r.closed, CLOSED_TEXT);
  assert.ok(r.rotate, 'rotation stays');
  await ui('addAccount', {});
  const s = await ui('state');
  assert.equal(s.selected, 1);
  const r2 = await ui('pqInfo');
  assert.equal(r2.view, 'closed');
  assert.equal(r2.text, CLOSED_TEXT);
  const no = await ui('pqEnrol', { network: 'testnet', maxFee: '1', checks: [true, true], from: s.accounts[1].address });
  assert.ok(no.error);
  assert.equal(chain.sent.length, 0);
  node.enrolOpen = true;
});

test('a service key of OysBio: the wallet shows why, and never enrols it', async () => {
  await clean();
  const s = await ui('state');
  assert.equal(getAddress(s.accounts[s.selected].address), SERVICE);
  const r = await ui('pqInfo');
  assert.equal(r.view, 'service');
  assert.equal(r.text, NEVER_ENROL_TEXT);
  assert.equal(r.enrol, undefined, 'no enrolment screen');
  const line = await ui('pqLine');
  assert.equal(line.view, 'service');
  const no = await ui('pqEnrol', { network: 'testnet', maxFee: '1', checks: [true, true], from: SERVICE });
  assert.equal(no.error, NEVER_ENROL_TEXT);
  assert.equal(chain.sent.length, 0);
});

test('an account imported with a private key cannot enrol', async () => {
  await clean();
  await ui('importKey', { key: '0x' + '11'.repeat(32) });
  const s = await ui('state');
  assert.equal(s.accounts[s.selected].type, 'key');
  const r = await ui('pqInfo');
  assert.equal(r.view, 'imported');
  assert.equal(r.text, IMPORTED_TEXT);
  const no = await ui('pqEnrol', { network: 'testnet', maxFee: '1', checks: [true, true], from: s.accounts[s.selected].address });
  assert.equal(no.error, IMPORTED_TEXT);
  assert.equal(chain.sent.length, 0);
});

test('Mainnet: another genesis shows nothing and sends nothing', async () => {
  // first on this RPC: the wallet keeps a genesis it has seen, so the wrong one is tried before the right one
  await clean();
  node.net = 'mainnet';
  node.mgen = '0x' + '2'.repeat(64);
  try {
    await ui('select', { index: 0 });
    await ui('setNetwork', { key: 'mainnet' });
    assert.equal((await ui('pqInfo')).view, 'hidden');
    assert.equal((await ui('pqLine')).view, 'hidden');
    const no = await ui('pqEnrol', { network: 'mainnet', maxFee: '1', checks: [true, true], from: ME });
    assert.match(no.error, /another genesis block/);
    assert.equal(chain.sent.length, 0);
  } finally { node.mgen = GM; }
});

test('Mainnet: before the fork (active: false) nothing shows; after it, the same offer, enrolment and line as on the Testnet', async () => {
  await clean();
  node.mactive = false;
  assert.equal((await ui('pqInfo')).view, 'hidden');
  assert.equal((await ui('pqLine')).view, 'hidden');
  const early = await ui('pqEnrol', { network: 'mainnet', maxFee: '1', checks: [true, true], from: ME });
  assert.match(early.error, /not active/);
  assert.equal(chain.sent.length, 0);
  node.mactive = true;
  const r = await ui('pqInfo');
  assert.equal(r.view, 'offer');
  assert.equal(r.network, 'mainnet');
  assert.match(r.enrol.bullets[5][1], /^Enrolment applies on .+ only\. Other networks are not affected\.$/);
  assert.doesNotMatch(r.enrol.bullets[5][1], /Testnet/);
  assert.equal(r.enrol.bullets.length, 8);
  assert.equal(node.est.at(-1).pqPublicKey, toHex(K1M.publicKey), 'the key of the Mainnet: made from its own chain id and genesis');
  assert.equal((await ui('pqLine')).view, 'offer');
  const ok = await ui('pqEnrol', { network: 'mainnet', maxFee: r.maxFee, checks: [true, true], from: ME });
  assert.ok(ok.hash, JSON.stringify(ok));
  const tx = parsePQTx(chain.sent[0]);
  assert.equal(tx.pqValid, true);
  assert.equal(tx.tx.chainId, 69797n);
  assert.equal(tx.tx.pqPublicKey, toHex(K1M.publicKey));
  assert.notEqual(toHex(K1M.publicKey), toHex(K1.publicKey), 'never the Testnet key');
  node.pqM.set(ME, K1M);
  const h = await ui('pqInfo');
  assert.equal(h.view, 'hybrid');
  const line = await ui('pqLine');
  assert.deepEqual([line.view, line.label, line.detail], ['hybrid', 'Protected by two keys', 'hybrid signatures (ECDSA + ML-DSA-44)']);
  // the vault offer needs coins in the vault: with an empty (unreadable) vault nothing is offered and nothing is sent
  assert.equal(line.vault, null);
  const q = await ui('pqVaultQuote', { network: 'mainnet', from: ME });
  assert.ok(q.error, JSON.stringify(q));
  assert.equal(chain.sent.length, 1);
});

test('Mainnet: an enrolled account pays with 0x50; a site gets the refusal; the Mainnet service keys are listed', async () => {
  await clean();
  await page('mpay', 'eth_sendTransaction', [{ from: ME, to: '0x00000000000000000000000000000000000000aa', value: '0x1' }], { origin: SITE });
  const [[id]] = await pend();
  const pv = await ui('preview', { id });
  await ui('resolve', { id, approve: true, maxFee: pv.quote.maxFee });
  const tx = parsePQTx(chain.sent[0], { verify: false });
  assert.equal(tx.tx.chainId, 69797n);
  assert.equal(pqVerify(tx.tx, K1M.publicKey), true);
  await clean();
  await page('mps', 'personal_sign', ['0x68656c6c6f', ME], { origin: SITE });
  assert.deepEqual((await pend()).map(([, p]) => p.kind), ['pqRefused']);
  assert.equal(neverEnrol(MAINNET, '0x840d9F4AdaaBe24c2939FfEDDD4579d827D5c74e'), true);
  await clean();
  await ui('setNetwork', { key: 'testnet' });
  node.net = 'testnet';
});

test('every build carries the gated code; no build flag is left', () => {
  const b = fs.readFileSync(new URL('../build.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(b, /__OYS_PQ__|--pq-lab/);
  for (const f of ['background.js', 'popup.js', 'core/pq-account.js', 'core/pq-names.js']) assert.doesNotMatch(fs.readFileSync(new URL('../src/' + f, import.meta.url), 'utf8'), /__OYS_PQ__/, f);
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  // the vault move sends the vault's coins to the account itself, through the vault's own reviewed send
  assert.match(bg, /async pqVaultMove\([^)]*\) \{[\s\S]{0,700}uiActions\.quantumSend\(\{ network: n\.key, to: address,/);
  assert.match(bg, /async pqVaultQuote\([^)]*\) \{[\s\S]{0,900}if \(!info \|\| !info\.enrolled\)/);
});

test('the popup draws every hybrid screen from the background answer', async () => {
  // the popup's own code, in a document that is just enough to draw a string (as in requests.test.mjs)
  const el = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k in t ? t[k] : (t[k] = k === 'dataset' || k === 'style' ? {} : k === 'innerHTML' || k === 'value' || k === 'textContent' ? '' : k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'querySelectorAll' ? () => [] : el())), set: (t, k, v) => { t[k] = v; return true; }, apply: () => el() });
  const els = {};
  globalThis.document = { getElementById: (i) => (els[i] = els[i] || el()), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, createElement: el, documentElement: el(), body: el(), head: el() };
  globalThis.window = globalThis; globalThis.addEventListener = () => {}; globalThis.location = { search: '?approve=1', href: 'x' };
  globalThis.MutationObserver = class { observe() {} }; globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  globalThis.close = () => {}; globalThis.requestAnimationFrame = () => 0;
  chrome.runtime.sendMessage = async (m) => ui(m.action, m.args);
  await clean();
  await load('popup.js', 'popup-pq.mjs', [{ name: 'tap', setup(b) { b.onLoad({ filter: /popup\.js$/ }, (a) => ({ contents: fs.readFileSync(a.path, 'utf8') + ';globalThis.__pq={screens:new Proxy(screens,{get:(t,k)=>(...a)=>String(t[k](...a))}),approveScreen:(...a)=>String(approveScreen(...a)),set:(s,v)=>{st=s;view=v;}};', loader: 'js' })); } }]);
  const words = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();
  const st = await ui('state');
  const offer = await (async () => { node.pq.delete(ME); const r = await ui('pqInfo'); return r; })();
  __pq.set(st, { name: 'pqHybrid', pq: offer });
  let h = __pq.screens.pqHybrid();
  assert.match(words(h), /Before you turn this on:/);
  assert.match(words(h), /Only the OysBio Wallet can send from this address afterwards\. Other wallets, hardware wallets and scripts/);
  assert.match(h, /data-act="pq-enrol" type="button" disabled/, 'off until both boxes are ticked');
  __pq.set(st, { name: 'pqHybrid', pq: offer, pqChecks: [true, true] });
  assert.doesNotMatch(__pq.screens.pqHybrid(), /data-act="pq-enrol" type="button" disabled/);
  node.pq.set(ME, K1);
  const hy = await ui('pqInfo');
  __pq.set(st, { name: 'pqHybrid', pq: hy });
  assert.match(words(__pq.screens.pqHybrid()), /Hybrid signatures \(ECDSA \+ ML-DSA-44\) since block 123/);
  __pq.set(st, { name: 'pqHybrid', pq: { view: 'service', network: 'testnet', label: PQ_LABEL, detail: PQ_DETAIL, text: NEVER_ENROL_TEXT } });
  assert.match(words(__pq.screens.pqHybrid()), /This address is a service key of OysBio/);
  assert.doesNotMatch(__pq.screens.pqHybrid(), /pq-enrol/, 'a service key gets no enrolment button');
  __pq.set(st, { name: 'pqRotate', pq: hy });
  assert.match(words(__pq.screens.pqRotate()), /Change the post-quantum key .*key version 2.*Network fee: about 0\.\d+ tOYS \(about 995,000 gas\)/);
  // the two request screens
  await page('ps2', 'personal_sign', ['0x68656c6c6f', ME], { origin: SITE });
  await page('sf2', 'eth_signTypedData_v4', [ME, JSON.stringify(safeTyped)], { origin: SITE });
  const st2 = await ui('state');
  __pq.set(st2, { name: 'approve' });
  h = __pq.approveScreen();
  assert.match(words(h), /Signature refused .*Nothing was signed\. If the site offers a normal on-chain approval, use that instead\.( \d+ more request\(s\) waiting\.)? Close$/);
  assert.doesNotMatch(h, /data-approve="1"/, 'only Close');
  __pq.set({ ...st2, pending: st2.pending.slice(1) }, { name: 'approve' });
  h = __pq.approveScreen();
  assert.match(words(h), /Approve this Safe transaction on chain .*approveHash.* Cancel Approve on chain/);
});

test('a hybrid transaction whose answer was lost (0.10.27): sent when the node has it, else in Activity and said, and never sent twice', async () => {
  await clean();
  const was = [chain.answer, node.net, node.pq.get(ME)], mine = chain.answer;
  node.pq.set(ME, K1);
  let has = true, tries = 0;
  chain.answer = (m) => {
    if (m.method === 'eth_sendRawTransaction') { tries++; chain.sent.push(m.params[0]); return { drop: true }; }
    if (m.method === 'eth_getTransactionByHash') return has ? { hash: m.params[0] } : null;
    return mine(m);
  };
  try {
    await ui('setNetwork', { key: 'testnet' });
    const args = { from: ME, network: 'testnet', to: '0x00000000000000000000000000000000000000aa', amount: '1' };
    for (has of [true, false]) {
      await L.set({ activity: [] }); chain.sent.length = 0; tries = 0;
      const q = await ui('quote', args);
      const r = await ui('send', { ...args, maxFee: q.maxFee });
      const { hash } = parsePQTx(chain.sent[0], { verify: false });
      const [e] = (await L.get('activity')).activity;
      assert.equal(tries, 1, 'sent once');
      assert.deepEqual([e.hash, e.status, !!e.unsure], [hash, 'pending', !has]);
      if (has) assert.equal(r.hash, hash, JSON.stringify(r));
      else { assert.match(r.error, /may have been sent/); assert.equal(r.unsure.hash, hash); }
    }
  } finally {
    [chain.answer, node.net] = was;
    if (was[2]) node.pq.set(ME, was[2]); else node.pq.delete(ME);
    await L.set({ activity: [] });
    await clean();
  }
});

test('a lock while the wallet waits for the network: nothing of the recovery phrase is made again after it (0.10.27)', async () => {
  await clean();
  const mine = chain.answer;
  let release, asked = false;
  const gate = new Promise((r) => { release = r; });
  try {
    await ui('setNetwork', { key: 'testnet' });
    chain.answer = async (m) => { if (m.method === 'oys_pqAccount') { asked = true; await gate; } return mine(m); };
    await ui('lock');
    assert.deepEqual(__pqSizes(), { seeds: 0, keys: 0 });
    await ui('unlock', { password: 'a-long-password-1' });
    const going = ui('pqInfo');
    for (let i = 0; i < 100 && !asked; i++) await sleep(20);
    assert.ok(asked);
    await ui('lock');
    release();
    const r = await going;
    assert.equal(r.error || r.rotateProblem, 'Unlock the wallet first.', 'an enrolled address says it on its screen');
    assert.deepEqual(__pqSizes(), { seeds: 0, keys: 0 }, 'no seed and no key after the lock');
    const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
    assert.match(bg, /function quantumVault\(\{ mnemonic, at \}[^\n]*\n\s+stillOpen\(at\);/, 'the same for the quantum vault');
  } finally {
    release();
    chain.answer = mine;
    await ui('unlock', { password: 'a-long-password-1' });
  }
});
