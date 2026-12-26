// The quantum vault in the wallet (0.7.3, 0.7.4): the same scheme as contracts/src/OysBioQuantumVault.sol, keys from
// the recovery phrase and the genesis block, the vault address through CreateX, the one-key-one-message journal rule,
// and the lookup of a key's public signature made elsewhere.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keccak256, concat, pad, toHex, getContractAddress, encodeFunctionData } from 'viem';
import * as Q from '../src/core/quantum.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'quantum-vault-code.json'), 'utf8'));
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const GENESIS = Q.QUANTUM_NETWORKS.testnet.genesis;
const MAIN_GENESIS = '0x' + 'ab'.repeat(32);
const master = '0x' + '11'.repeat(32);
const salt = '0x' + '22'.repeat(32);
const msg = { chainId: 69798, vault: '0x00000000000000000000000000000000000000aa', nonce: 3, to: '0x00000000000000000000000000000000000000bb', value: 10n ** 18n, data: '0x1234', minGas: 30000n, nextKeyHash: '0x' + '33'.repeat(32) };

test('vectors of contracts/scripts/quantum-vault.mjs (whose output the Foundry tests check against the contract)', () => {
  assert.equal(Q.keyHash(salt, master, 0), '0xd4a702a38b2761d0ce95464635a0c8a69c688d3fe4c291c07e3aa8c964625c30');
  assert.equal(Q.keyHash(salt, master, 3), '0x28f6ecbec2d0a81adfaf9dec77b0b43cc243d923704401deb9bd7612f0f7a948');
  const m = Q.messageHash(msg);
  assert.equal(m, '0x567fb52606aa1198d6cb9b95ca0f8d3558d708b3b96229b0651e97181a81e4d7');
  const sig = Q.sign(salt, master, 3, m);
  assert.equal(sig[0], '0x1525d5af5557ea4d4488edf9b4e4587901c476dab1c476491b2f17abc9df9e73');
  assert.equal(sig[66], '0x46fdd073ab7a3a3e73f9ee32a4112e0d95494256eec1127c7548426f376e50c1');
  assert.deepEqual(Q.digits(m).slice(-3), [1, 15, 6]);
});

test('a signature proves its key for its message only', () => {
  const m = Q.messageHash(msg);
  const sig = Q.sign(salt, master, 3, m);
  assert.equal(Q.proves(salt, m, sig), Q.keyHash(salt, master, 3));
  const other = Q.messageHash({ ...msg, value: msg.value + 1n });
  assert.notEqual(Q.proves(salt, other, sig), Q.keyHash(salt, master, 3));
  assert.notEqual(Q.proves('0x' + '44'.repeat(32), m, sig), Q.keyHash(salt, master, 3));
  const bad = [...sig];
  bad[10] = '0x' + '00'.repeat(32);
  assert.notEqual(Q.proves(salt, m, bad), Q.keyHash(salt, master, 3));
});

test('the same as the signer library of the contracts, on random inputs (chain repository only)', async (t) => {
  const lib = path.join(HERE, '..', '..', 'contracts', 'scripts', 'quantum-vault.mjs');
  if (!fs.existsSync(lib)) return t.skip('contracts not in this checkout');
  const C = await import(pathToFileURL(lib).href);
  for (let k = 0; k < 3; k++) {
    const ms = toHex(crypto.randomBytes(32));
    const sl = toHex(crypto.randomBytes(32));
    const i = crypto.randomInt(0, 1000);
    const m = toHex(crypto.randomBytes(32));
    assert.equal(Q.keyHash(sl, ms, i), C.keyHash(sl, ms, i));
    assert.deepEqual(Q.sign(sl, ms, i, m), C.sign(sl, ms, i, m));
    assert.equal(Q.DOMAIN, C.DOMAIN);
  }
});

test('the creation code is OysBioQuantumVault 0.1.1 (pinned; equal to the artifact in the chain repository)', () => {
  assert.equal(CODE.version, '0.1.1');
  assert.equal(CODE.compiler, 'v0.8.38+commit.1835d247');
  assert.equal(crypto.createHash('sha256').update(CODE.bytecode).digest('hex'), CODE.bytecodeSha256);
  assert.equal(CODE.bytecodeSha256, 'f27e05eba6f8b8cef07758306c9e2fc11fe0ec7d59eb1e55397f460fe9cbe373');
  const art = path.join(HERE, '..', '..', 'contracts', 'artifacts', 'OysBioQuantumVault.json');
  if (fs.existsSync(art)) {
    const a = JSON.parse(fs.readFileSync(art, 'utf8'));
    assert.equal(a.bytecode, CODE.bytecode);
    // execute returns the call's success only: 0.1.1 never copies the callee's return data
    const ex = a.abi.find((x) => x.name === 'execute');
    assert.deepEqual(ex.outputs.map((o) => o.type), Q.VAULT_ABI.find((x) => x.name === 'execute').outputs.map((o) => o.type));
    assert.deepEqual(ex.outputs.map((o) => o.type), ['bool']);
  }
});

test('keys come from the recovery phrase, one master per network and genesis; the address is what CreateX gives on the testnet', () => {
  const a = Q.vaultOf(ABANDON, 69798, GENESIS);
  const b = Q.vaultOf(ABANDON, 69798, GENESIS);
  assert.equal(a.master, b.master);
  assert.equal(a.address, b.address);
  // checked against CreateX on OysBio Chain Testnet (eth_call of deployCreate2 with OysBioQuantumVault 0.1.1), 9 Dec 2026
  assert.equal(a.address, '0xEC31990621ac2e645af470391c98989E90CC7657');
  const restarted = Q.vaultOf(ABANDON, 69798, '0x' + '01'.repeat(32));
  assert.notEqual(restarted.master, a.master, 'a restart of the testnet from a new genesis brings new keys, never the used ones');
  assert.notEqual(restarted.address, a.address);
  assert.throws(() => Q.vaultOf(ABANDON, 69798), /32 bytes/, 'no vault without the genesis');
  const main = Q.vaultOf(ABANDON, 69797, MAIN_GENESIS);
  assert.notEqual(main.master, a.master, 'a key is never shared between the vaults of two networks');
  assert.notEqual(main.salt, a.salt);
  assert.notEqual(main.address, a.address);
  const other = Q.vaultOf('legal winner thank year wave sausage worth useful legal winner thank yellow', 69798, GENESIS);
  assert.notEqual(other.address, a.address);
  assert.notEqual(Q.vaultOf(ABANDON, 69798, GENESIS, 1).address, a.address, 'a second vault index gives another vault');
});

test('CREATE2 through CreateX: zero-address salt bound to the chain, as CreateX._guard computes it', () => {
  const s = Q.createxSalt(0);
  assert.match(s, /^0x0{40}010{22}$/);
  assert.equal(Q.guardedSalt(69798), keccak256(concat([pad(toHex(69798n), { size: 32 }), s])));
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  assert.equal(v.address, getContractAddress({ opcode: 'CREATE2', from: Q.CREATEX, salt: Q.guardedSalt(69798), bytecodeHash: keccak256(v.initCode) }));
  assert.ok(v.initCode.startsWith(CODE.bytecode), 'the init code is the pinned creation code with its arguments');
  assert.equal(v.initCode.length, CODE.bytecode.length + 128);
});

test('journal: a key signs one message; the same one again is a resend, another one is refused', () => {
  let j = Q.journalOf(null);
  assert.deepEqual(j, { max: -1, e: {} });
  assert.equal(Q.journalCheck(j, 4, '0xaa'), 'new');
  j = Q.journalAdd(j, 4, { m: '0xAA' });
  assert.equal(j.max, 4);
  assert.equal(Q.journalCheck(j, 4, '0xaa'), 'same');
  assert.throws(() => Q.journalCheck(j, 4, '0xbb'), /already signed another transfer/);
  assert.equal(Q.journalCheck(j, 5, '0xbb'), 'new');
});

test('journal: the highest used key is kept for good, so a pruned or lower key never signs again', () => {
  let j = Q.journalOf(null);
  for (let i = 0; i <= 9; i++) j = Q.journalAdd(j, i, { m: '0x0' + i });
  j = Q.journalPrune(j, 9);
  assert.deepEqual(Object.keys(j.e).map(Number), [4, 5, 6, 7, 8, 9]);
  assert.equal(j.max, 9);
  // an RPC that reports a lower nonce (key 2's hash is public: key 1 named it) gets no signature for key 2 or 9 again
  assert.throws(() => Q.journalCheck(j, 2, '0xff'), /signed in this browser before/);
  assert.throws(() => Q.journalCheck(j, 9, '0xff'), /already signed another transfer/);
  assert.equal(Q.journalCheck(j, 10, '0xff'), 'new');
  // pruning by any nonce keeps max: even everything pruned, keys up to 9 stay refused
  const empty = Q.journalPrune(j, 1000);
  assert.deepEqual(empty.e, {});
  assert.throws(() => Q.journalCheck(empty, 9, '0x09'), /signed in this browser before/);
  // the 0.7.3 layout ({ index: entry }) reads with its highest index as max
  const old = Q.journalOf({ 3: { m: '0x03' }, 7: { m: '0x07' } });
  assert.equal(old.max, 7);
  assert.equal(Q.journalCheck(old, 7, '0x07'), 'same');
  assert.throws(() => Q.journalCheck(old, 5, '0x05'), /signed in this browser before/);
});

test('a public signature of a key is recognised in a transaction to the vault (made from another browser)', () => {
  assert.equal(Q.EXECUTE_SELECTOR, '0x20f6c4a0');
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const k3 = Q.keyHash(v.salt, v.master, 3);
  const call = { chainId: 69798, vault: v.address, nonce: 3, to: '0x00000000000000000000000000000000000000bb', value: 5n, data: '0x', minGas: 30000n, nextKeyHash: Q.keyHash(v.salt, v.master, 4) };
  const m = Q.messageHash(call);
  const sig = Q.sign(v.salt, v.master, 3, m);
  const input = encodeFunctionData({ abi: Q.VAULT_ABI, functionName: 'execute', args: [call.to, call.value, call.data, call.minGas, call.nextKeyHash, sig] });
  const look = { chainId: 69798, vault: v.address, salt: v.salt, index: 3, keyHash: k3 };
  const f = Q.signedBy(input, look);
  assert.equal(f.m, m);
  assert.equal(f.to.toLowerCase(), call.to);
  assert.equal(f.value, '5');
  assert.equal(f.minGas, '30000');
  // not key 3's signature: another key index, another vault, another call, or not an execute at all
  assert.equal(Q.signedBy(input, { ...look, index: 2, keyHash: Q.keyHash(v.salt, v.master, 2) }), null);
  assert.equal(Q.signedBy(input, { ...look, vault: '0x00000000000000000000000000000000000000aa' }), null);
  const other = encodeFunctionData({ abi: Q.VAULT_ABI, functionName: 'execute', args: [call.to, 6n, call.data, call.minGas, call.nextKeyHash, sig] });
  assert.equal(Q.signedBy(other, look), null);
  assert.equal(Q.signedBy('0xa9059cbb' + '00'.repeat(64), look), null);
  assert.equal(Q.signedBy('0x20f6c4a0', look), null);
});

test('both OysBio networks offer the vault, each pinned to its genesis; every other chain is refused', async () => {
  const { NETWORKS } = await import('../src/core/networks.js');
  assert.deepEqual(Object.keys(Q.QUANTUM_NETWORKS).sort(), ['mainnet', 'testnet']);
  assert.equal(NETWORKS.mainnet.id, 69797, 'the key is the one the network list uses for OysBio Mainnet');
  assert.equal(Q.QUANTUM_NETWORKS.mainnet.genesis, '0x0c2a77053c33b3b796c15daf41232c6065b76aafc775231058f3d7b80396c441');
  assert.equal(Q.QUANTUM_NETWORKS.mainnet.createx, Q.CREATEX);
  for (const [k, n] of Object.entries(NETWORKS)) assert.equal(!!Q.QUANTUM_NETWORKS[k], !!n.oysbio, `${k}: the vault only on OysBio Chain`);
  for (const k of ['ethereum', 'base', 'arbitrum', 'bsc', 'custom-1']) assert.equal(Q.QUANTUM_NETWORKS[k], undefined, k);
  // Mainnet and Testnet give the same phrase two different vaults (chain id and genesis are mixed in)
  const m = 'test test test test test test test test test test test junk';
  assert.notEqual(Q.vaultOf(m, 69797, Q.QUANTUM_NETWORKS.mainnet.genesis).address, Q.vaultOf(m, 69798, Q.QUANTUM_NETWORKS.testnet.genesis).address);
  // the background refuses another chain, and nothing user-facing claims more than it is
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  assert.match(bg, /if \(!QUANTUM_NETWORKS\[n\.key\]\) throw new Error\(QUANTUM_ONLY\)/);
  assert.match(bg, /if \(!QUANTUM_NETWORKS\[n\.key\]\) return \{ \.\.\.base, available: false \}/);
  const ui = fs.readFileSync(path.join(HERE, '..', 'src', 'popup.js'), 'utf8');
  for (const t of [bg, ui]) assert.doesNotMatch(t, /quantum[- ](safe|proof)/i);
  assert.doesNotMatch(bg.slice(bg.indexOf('const QUANTUM_ONLY'), bg.indexOf('const QUANTUM_PHRASE')), /testnet/i);
  const screen = ui.slice(ui.indexOf('  quantum: () => {'), ui.indexOf('  quantumSend: () => {'));
  assert.doesNotMatch(screen, /Testnet only|key: 'testnet'/);
});

test('the journal is written only inside quantumLocked, and the vault screen only reads it', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const info = bg.slice(bg.indexOf('async quantumInfo()'), bg.indexOf('async quantumCreate('));
  assert.doesNotMatch(info, /quantumJournalSave|quantumAdopt|L\.set/, 'quantumInfo does not write');
  // the writers: quantumAdopt and quantumSign (helpers) and reset; the actions that reach them are all locked
  const writers = [...bg.matchAll(/^(?:async )?function (\w+)[^\n]*\n(?:(?!^(?:async )?function )[\s\S])*?quantumJournalSave\(/gm)].map((x) => x[1]);
  assert.deepEqual(writers.sort(), ['quantumAdopt', 'quantumSign']);
  for (const a of ['quantumCreate', 'quantumQuote', 'quantumSend', 'quantumResend']) {
    const body = bg.slice(bg.indexOf(`async ${a}(`), bg.indexOf(`async ${a}(`) + 400);
    assert.match(body, /return quantumLocked\(/, `${a} runs inside quantumLocked`);
  }
  const reset = bg.slice(bg.indexOf('async reset('), bg.indexOf('async reset(') + 900);
  assert.match(reset, /await quantumLocked\(/);
  assert.match(reset, /QJ_PREFIX/);
  // a transfer is signed by the vault the review showed
  assert.match(bg, /async quantumSend\(args\) \{\n\s+if \(!args \|\| !args\.vault\)/);
  assert.match(bg, /async quantumResend\(args\) \{\n\s+if \(!args \|\| !args\.vault\)/);
});

test('the vault secret never reaches the popup: the background answers with public fields only', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const info = bg.slice(bg.indexOf('async quantumInfo()'), bg.indexOf('async quantumCreate('));
  assert.ok(info.length > 200);
  assert.doesNotMatch(info, /master|initCode:|salt:/, 'quantumInfo returns no master, salt or init code');
  const popup = fs.readFileSync(path.join(HERE, '..', 'src', 'popup.js'), 'utf8');
  assert.doesNotMatch(popup, /\.master\b/);
});

test('creating a vault is bound to the fee the vault screen showed (OYS-817)', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const info = bg.slice(bg.indexOf('async quantumInfo()'), bg.indexOf('async quantumCreate('));
  assert.match(info, /deployed: false, fee: fee\.toString\(\), feeShown: fee\.toString\(\)/, 'the screen for a vault not yet created carries feeShown');
  const create = bg.slice(bg.indexOf('async quantumCreate('), bg.indexOf('async quantumCreate(') + 2000);
  assert.match(create, /if \(!shown\) throw new Error/, 'no shown fee, nothing is sent');
  assert.match(create, /sendFrom\(account, n, \{ to: CREATEX[^\n]*\}, shown\)/, 'the creation is sent with the shown fee as its cap');
});

// ---- 0.10.8: audit/continuous-20261222/quantum-vault-mainnet.md QV-1, QV-2, QV-4, QV-5, QV-10 ----

test('QV-2: the Mainnet vault address of a fixed phrase is pinned, and every released derivation is kept', () => {
  const main = Q.vaultOf(ABANDON, 69797, Q.QUANTUM_NETWORKS.mainnet.genesis);
  // checked against CreateX on OysBio Mainnet (eth_call of deployCreate2 with OysBioQuantumVault 0.1.1), 22 Dec 2026
  assert.equal(main.address, '0x9386Ea1c886e9146b08323746603D3cfca0E5b86');
  assert.equal(main.derivation, 'master-v2/vault-0.1.1');
  assert.ok(Q.DERIVATIONS.length >= 1);
  const first = Q.DERIVATIONS[Q.DERIVATIONS.length - 1];
  assert.equal(first.id, 'master-v2/vault-0.1.1', 'the derivation of 0.7.4 to 0.10.7 stays in the list for good');
  assert.equal(first.code.bytecodeSha256, CODE.bytecodeSha256);
  assert.equal(first.genesis.mainnet, Q.QUANTUM_NETWORKS.mainnet.genesis);
  assert.equal(first.genesis.testnet, Q.QUANTUM_NETWORKS.testnet.genesis);
  assert.equal(new Set(Q.DERIVATIONS.map((d) => d.id)).size, Q.DERIVATIONS.length);
  // the default derivation is the newest entry, and an explicit one gives the same vault
  assert.equal(Q.vaultOf(ABANDON, 69797, Q.QUANTUM_NETWORKS.mainnet.genesis, 0, Q.DERIVATIONS[0]).address, main.address);
  assert.deepEqual(Q.derivationsFor('mainnet', Q.QUANTUM_NETWORKS.mainnet.genesis.toUpperCase().replace('0X', '0x')).map((d) => d.id), Q.DERIVATIONS.filter((d) => d.genesis.mainnet).map((d) => d.id));
  assert.deepEqual(Q.derivationsFor('mainnet', '0x' + '01'.repeat(32)), [], 'an unknown genesis has no derivation');
  assert.deepEqual(Q.derivationsFor('ethereum', Q.QUANTUM_NETWORKS.mainnet.genesis), []);
  // another (hypothetical) master tag gives another vault: why old entries must never be edited
  const other = { ...first, id: 'x', masterTag: 'something else' };
  assert.notEqual(Q.vaultOf(ABANDON, 69797, Q.QUANTUM_NETWORKS.mainnet.genesis, 0, other).address, main.address);
  // the background scans every derivation for a deployed vault, and the screen names older ones
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  assert.match(bg, /function quantumDerivations\(/);
  assert.match(bg, /async function quantumVaults\(/);
  const info = bg.slice(bg.indexOf('async quantumInfo()'), bg.indexOf('async quantumCreate('));
  assert.match(info, /others/);
});

test('QV-1a: the dry run signs with a throw-away key and overrides the vault key; the real signature is never in an eth_call', () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const call = { chainId: 69798, vault: v.address, salt: v.salt, nonce: 2, to: '0x00000000000000000000000000000000000000bb', value: 7n, data: '0x', minGas: 30000n };
  const r1 = '0x' + crypto.randomBytes(32).toString('hex');
  const d = Q.dryRun(call, r1);
  assert.equal(Q.KEYHASH_SLOT, '0x' + '00'.repeat(32), 'keyHash is storage slot 0 of OysBioQuantumVault');
  assert.equal(d.stateOverride.length, 1);
  assert.equal(d.stateOverride[0].address, v.address);
  assert.equal(d.stateOverride[0].stateDiff[0].slot, Q.KEYHASH_SLOT);
  const [to, value, data, minGas, next, sig] = d.args;
  assert.equal(to, call.to);
  assert.equal(value, 7n);
  assert.equal(minGas, 30000n);
  const m = Q.messageHash({ chainId: 69798, vault: v.address, nonce: 2, to, value, data, minGas, nextKeyHash: next });
  assert.equal(Q.proves(v.salt, m, sig), d.stateOverride[0].stateDiff[0].value, 'the dummy signature proves the overridden key, so execute runs all its checks');
  // nothing of the vault's own keys
  for (let i = 0; i < 5; i++) {
    assert.notEqual(d.stateOverride[0].stateDiff[0].value, Q.keyHash(v.salt, v.master, i));
    assert.notEqual(next, Q.keyHash(v.salt, v.master, i));
  }
  const realNext = Q.keyHash(v.salt, v.master, 3);
  const real = Q.sign(v.salt, v.master, 2, Q.messageHash({ ...call, nextKeyHash: realNext }));
  assert.notDeepEqual(sig, real);
  assert.notDeepEqual(Q.dryRun(call, '0x' + crypto.randomBytes(32).toString('hex')).args[5], sig, 'a new throw-away key each time');
  // the background: the simulation uses the dry run only, and the real transaction carries a fixed gas (no estimate)
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const fn = bg.slice(bg.indexOf('async function quantumSign('), bg.indexOf('async function quantumSign(') + 4000);
  const sims = [...fn.matchAll(/simulateContract\(([^\n]*)\)/g)].map((x) => x[1]);
  assert.equal(sims.length, 1, 'one simulation in quantumSign');
  assert.match(sims[0], /args: dry\.args, stateOverride: dry\.stateOverride/);
  assert.ok(fn.indexOf('simulateContract') < fn.indexOf('sign(v.salt, v.master'), 'the real signature is made after the dry run');
  assert.match(fn, /sendFrom\(account, n, \{ to: v\.address, data: encodeFunctionData\(\{ abi: VAULT_ABI, functionName: 'execute', args \}\), gas: qGasShown\(call\.minGas\) \}, shown\)/);
  assert.match(fn, /crypto\.getRandomValues\(new Uint8Array\(32\)\)/);
  // no other path sends a real vault signature to an eth_call or eth_estimateGas
  assert.equal([...bg.matchAll(/functionName: 'execute'/g)].length, 2, 'execute appears in the dry run and the real send only');
});

test('QV-10: a token transfer that answers false is refused before a key is used', () => {
  const t = encodeFunctionData({ abi: [{ type: 'function', name: 'transfer', inputs: [{ type: 'address' }, { type: 'uint256' }], outputs: [{ type: 'bool' }] }], functionName: 'transfer', args: ['0x00000000000000000000000000000000000000bb', 1n] });
  assert.equal(Q.tokenSaidNo(t, '0x' + '00'.repeat(32)), true);
  assert.equal(Q.tokenSaidNo(t, '0x' + '00'.repeat(31) + '01'), false);
  assert.equal(Q.tokenSaidNo(t, '0x'), false, 'a token without a return value: the revert check decides');
  assert.equal(Q.tokenSaidNo(t, undefined), false);
  assert.equal(Q.tokenSaidNo('0x', '0x' + '00'.repeat(32)), false, 'a coin transfer has no answer to read');
  assert.equal(Q.tokenSaidNo('0x095ea7b3' + '00'.repeat(64), '0x' + '00'.repeat(32)), false, 'only transfer(…)');
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const qc = bg.slice(bg.indexOf('async function quantumCall('), bg.indexOf('async function quantumSign('));
  assert.match(qc, /if \(tokenSaidNo\(data, answer\)\) throw new Error\(/);
});

// a made-up network for findPublished: `rows` are the vault's transactions, newest first. api 'calls': the explorer has
// /api/vault-calls (execute calls only, `callsMax` a page); 'pages': only the address list; '404': calls answers 404
function lookupWorld({ rows = [], txs = {}, executed = [], head = 1000, indexed: idx = 1000, noIndexed = false, blocks = {}, pending = [], pageSize = 25, down = false, api = 'calls', callsMax = 500 }) {
  const reads = { pages: 0, calls: 0, from: [], txs: 0, blocks: [] };
  const indexed = noIndexed ? undefined : idx;
  const io = {
    pending: async () => pending,
    executed: async () => executed,
    head: async () => BigInt(head),
    page: async (p) => {
      reads.pages = Math.max(reads.pages, p);
      if (down) throw new Error('503');
      return { txs: rows.slice((p - 1) * pageSize, p * pageSize), pageSize, indexed };
    },
    tx: async (h) => { reads.txs++; return txs[h] === undefined ? null : txs[h]; },
    block: async (b) => { reads.blocks.push(b); return blocks[b] || []; },
  };
  if (api !== 'pages') {
    io.calls = async (from, before) => {
      reads.calls++;
      reads.from.push(from);
      if (api === '404') throw Object.assign(new Error('404'), { status: 404 });
      if (down) throw Object.assign(new Error('503'), { status: 503 });
      const list = rows.filter((t) => t.method === Q.EXECUTE_SELECTOR && t.block >= from);
      const at = before ? Number(before) : 0;
      const calls = list.slice(at, at + callsMax).map((t) => ({ hash: t.hash, block: t.block, index: 0, status: t.status ?? 1 }));
      return { calls, indexed, next: at + callsMax < list.length ? String(at + callsMax) : null, max: callsMax };
    };
  }
  return { reads, io };
}
const hx = (i) => '0x' + i.toString(16).padStart(64, '0');
const lookOf = (v, index) => ({ chainId: 69798, vault: v.address, salt: v.salt, index, keyHash: Q.keyHash(v.salt, v.master, index) });
function signedInput(v, index) {
  const call = { chainId: 69798, vault: v.address, nonce: index, to: '0x00000000000000000000000000000000000000bb', value: 9n, data: '0x', minGas: 30000n, nextKeyHash: Q.keyHash(v.salt, v.master, index + 1) };
  const sig = Q.sign(v.salt, v.master, index, Q.messageHash(call));
  return { call, input: encodeFunctionData({ abi: Q.VAULT_ABI, functionName: 'execute', args: [call.to, call.value, call.data, call.minGas, call.nextKeyHash, sig] }) };
}

test('QV-1b: the lookup reads every execute call of the vault and finds a reverted signature of the key, through either explorer list', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 4;
  const { call, input } = signedInput(v, index);
  const rows = [];
  const txs = {};
  for (let i = 0; i < 60; i++) {
    const h = hx(i);
    rows.push({ hash: h, block: 1000 - i, method: i % 2 ? '0x' : Q.EXECUTE_SELECTOR, to: v.address, status: i === 56 ? 0 : 1 });
    txs[h] = { to: v.address, input: i % 2 ? '0x' : '0x20f6c4a0' };
  }
  const hit = rows[56].hash; // page 3 of the address list (rows 50 to 59), a reverted execute
  txs[hit] = { to: v.address, input };
  const look = lookOf(v, index);
  for (const api of ['calls', 'pages', '404']) {
    const w = lookupWorld({ rows, txs, api, callsMax: 7 });
    const f = await Q.findPublished(w.io, look);
    assert.ok(f, `found (${api})`);
    assert.equal(f.hash, hit);
    assert.equal(f.m, Q.messageHash(call));
    if (api === 'calls') assert.equal(w.reads.pages, 0, 'the address list is not needed');
    else assert.equal(w.reads.pages, 3, 'read to the last page');
  }
  // without it: null after the whole history
  txs[hit] = { to: v.address, input: '0x20f6c4a0' };
  assert.equal(await Q.findPublished(lookupWorld({ rows, txs }).io, look), null);
  // a pending one is found without the explorer list
  const pw = lookupWorld({ rows: [], pending: [{ hash: '0xabc', to: v.address, input }] });
  assert.equal((await Q.findPublished(pw.io, look)).hash, '0xabc');
});

test('QR5: thousands of deposits, or thousands of execute calls, do not lock the vault', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 1;
  const { input } = signedInput(v, index);
  const rows = [];
  const txs = {};
  for (let i = 0; i < 6000; i++) rows.push({ hash: hx(i), block: 100000 - i, method: '0x', to: v.address });
  for (let i = 0; i < 2500; i++) {
    const h = hx(10000 + i);
    rows.push({ hash: h, block: 90000 - i, method: Q.EXECUTE_SELECTOR, to: v.address, status: 0 });
    txs[h] = { to: v.address, input: '0x20f6c4a0' + '00'.repeat(64) };
  }
  txs[hx(12499)] = { to: v.address, input };
  const w = lookupWorld({ rows, txs, head: 100000, indexed: 100000 });
  const f = await Q.findPublished(w.io, lookOf(v, index));
  assert.equal(f && f.hash, hx(12499), 'the signature under 2,500 garbage calls and 6,000 deposits is found');
  assert.equal(w.reads.pages, 0);
  assert.equal(w.reads.calls, 5, '500 calls a page');
  assert.ok(Q.LOOKUP_MAX_CALLS >= 10000 && Q.LOOKUP_MAX_PAGES >= 400, 'no low caps');
  // the recovery path when even that is not enough is written down
  const doc = fs.readFileSync(path.join(HERE, '..', 'docs', 'quantum-vault.md'), 'utf8');
  assert.match(doc, /## When the check refuses/);
});

test('QV-1b: the lookup window starts a margin before the key became current (on-chain Executed events)', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 3;
  const look = lookOf(v, index);
  const rows = [];
  for (let i = 0; i < 200; i++) rows.push({ hash: hx(i), block: 1000 - i, method: '0x', to: v.address });
  // key #2 ran at block 990: key #3 became current then, so it can only have signed after it (64 blocks of margin)
  const executed = [{ nonce: 0n, blockNumber: 900n }, { nonce: 1n, blockNumber: 950n }, { nonce: 2n, blockNumber: 990n }];
  const w = lookupWorld({ rows, executed, api: 'pages' });
  assert.equal(await Q.findPublished(w.io, look), null);
  assert.equal(w.reads.pages, 4, 'stops at the page that reaches block 926, not at page 8');
  const wc = lookupWorld({ rows, executed });
  await Q.findPublished(wc.io, look);
  assert.deepEqual(wc.reads.from, [990 - Q.LOOKUP_MARGIN]);
  // inconsistent events (a missing nonce): the whole history is read
  const w2 = lookupWorld({ rows, executed: executed.slice(1), api: 'pages' });
  assert.equal(await Q.findPublished(w2.io, look), null);
  assert.equal(w2.reads.pages, 9, 'every page, to the first short one');
  // an event from a block the network does not have yet (QR11)
  await assert.rejects(Q.findPublished(lookupWorld({ rows, executed: [...executed.slice(0, 2), { nonce: 2n, blockNumber: 5000n }] }).io, look), (e) => e instanceof Q.LookupRefused && /blocks it does not have/.test(e.message));
});

test('QV-1b: the lookup refuses, and nothing is signed, when it cannot be sure', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const look = lookOf(v, 1);
  const many = [];
  for (let i = 0; i < Q.LOOKUP_MAX_PAGES * 25 + 5; i++) many.push({ hash: hx(i), block: 100000 - i, method: '0x', to: v.address });
  await assert.rejects(Q.findPublished(lookupWorld({ rows: many, api: 'pages' }).io, look), (e) => e instanceof Q.LookupRefused && /more than 10000 transactions/.test(e.message) && /nothing was signed/.test(e.message));
  for (const api of ['calls', 'pages']) await assert.rejects(Q.findPublished(lookupWorld({ down: true, api }).io, look), (e) => e instanceof Q.LookupRefused && /explorer could not be reached/.test(e.message));
  const noList = lookupWorld({ api: 'pages' });
  noList.io.page = async () => ({ error: 'x' });
  await assert.rejects(Q.findPublished(noList.io, look), /without a list of transactions/);
  const noCalls = lookupWorld({});
  noCalls.io.calls = async () => ({ error: 'x' });
  await assert.rejects(Q.findPublished(noCalls.io, look), /without a list of vault calls/);
  const loop = lookupWorld({});
  loop.io.calls = async () => ({ calls: [], indexed: 1000, next: '7' });
  await assert.rejects(Q.findPublished(loop.io, look), /broken list of vault calls/);
  // the explorer far behind the network
  await assert.rejects(Q.findPublished(lookupWorld({ head: 1000, indexed: 1000 - Q.LOOKUP_MAX_LAG - 1 }).io, look), /blocks behind the network/);
  // QR3: no usable "indexed" (missing, -1 after a reset, a string, a fraction)
  for (const api of ['calls', 'pages']) {
    for (const indexed of [undefined, -1, '1000', 999.5, null]) {
      await assert.rejects(Q.findPublished(lookupWorld({ head: 1003, indexed, noIndexed: indexed === undefined, api }).io, look), (e) => e instanceof Q.LookupRefused && /how far it has read the chain/.test(e.message), `${api} ${indexed}`);
    }
  }
  // an explorer ahead of the RPC is fine
  assert.equal(await Q.findPublished(lookupWorld({ head: 990, indexed: 1000 }).io, look), null);
  // QR4: the address list without its page size
  for (const pageSize of [undefined, '25', 0]) {
    const w = lookupWorld({ rows: many.slice(0, 30), api: 'pages' });
    w.io.page = async (p) => ({ txs: many.slice((p - 1) * 20, p * 20), pageSize, indexed: 1000 });
    await assert.rejects(Q.findPublished(w.io, look), /how many transactions a page holds/);
  }
  // too many execute calls to read
  const ex = [];
  for (let i = 0; i < Q.LOOKUP_MAX_CALLS + 1; i++) ex.push({ hash: hx(i), block: 100000 - i, method: Q.EXECUTE_SELECTOR, to: v.address });
  await assert.rejects(Q.findPublished(lookupWorld({ rows: ex, head: 100000, indexed: 100000 }).io, look), /more than 10000 vault calls/);
  // an execute whose transaction cannot be read
  await assert.rejects(Q.findPublished(lookupWorld({ rows: ex.slice(0, 3), head: 100000, indexed: 100000 }).io, look), /could not be read/);
});

test('QV-1b: blocks the explorer has not indexed yet are read from the network', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 0;
  const { input } = signedInput(v, index);
  const w = lookupWorld({ head: 1010, indexed: 1000, blocks: { 1007: [{ hash: '0xfeed', to: v.address, input }, { hash: '0xbeef', to: '0x00000000000000000000000000000000000000cc', input }] } });
  const f = await Q.findPublished(w.io, lookOf(v, index));
  assert.equal(f.hash, '0xfeed');
  assert.deepEqual(w.reads.blocks, [1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010]);
  const broken = lookupWorld({ head: 1003, indexed: 1000 });
  broken.io.block = async () => { throw new Error('x'); };
  await assert.rejects(Q.findPublished(broken.io, lookOf(v, index)), /Block 1001 could not be read/);
});

test('QV-1c: a first signature from an empty journal always needs the lookup, and the review warns', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const adopt = bg.slice(bg.indexOf('async function quantumAdopt('), bg.indexOf('async function quantumAdopt(') + 500);
  assert.match(adopt, /const found = await quantumPublished\(ctx\);/, 'no try/catch: a refused lookup stops the signature');
  assert.doesNotMatch(adopt, /catch/);
  const pub = bg.slice(bg.indexOf('async function quantumPublished('), bg.indexOf('async function quantumAdopt('));
  assert.match(pub, /return findPublished\(io,/);
  assert.match(pub, /&page=\$\{p\}/);
  // OYS-972 (0.10.16): a network without an explorer is read through the network, not refused
  assert.doesNotMatch(pub, /if \(!n\.explorer\) throw/);
  assert.match(pub, /if \(n\.explorer\) \{\n\s+\/\/ the vault's execute\(\) calls only/);
  for (const k of ['executedIn', 'createdIn', 'mark', 'saveMark', 'block']) assert.match(pub, new RegExp(`\\n    ${k}: `), k);
  assert.match(pub, /transport: http\(n\.rpc, \{ batch: \{ batchSize: LOOKUP_RPC_BATCH, wait: 0 \} \}\)/);
  assert.match(pub, /address: CREATEX, abi: CREATEX_ABI, eventName: 'ContractCreation', args: \{ newContract: v\.address \}, fromBlock: BigInt\(from\), toBlock: BigInt\(to\)/);
  assert.match(pub, /eventName: 'Executed', fromBlock: BigInt\(from\), toBlock: BigInt\(to\)/);
  assert.match(pub, /if \(!got \|\| !Array\.isArray\(got\.transactions\)\) throw new Error/, 'a block without its transactions is never an empty block');
  assert.match(bg, /const qsKey = \(chainId, vault\) => `qscan:\$\{chainId\}:\$\{String\(vault\)\.toLowerCase\(\)\}`;/);
  // "Erase this wallet" keeps the journals only: the marks (a shortcut) go with the rest
  assert.match(bg, /filter\(\(\[k\]\) => k === QJ_LEGACY \|\| k\.startsWith\(QJ_PREFIX\)\)/);
  assert.ok(!'qscan:'.startsWith('qj:'));
  const quote = bg.slice(bg.indexOf('async quantumQuote('), bg.indexOf('async quantumQuote(') + 3000);
  assert.match(quote, /const fresh = j\.max < 0 && ctx\.nonce > 0;/);
  assert.match(quote, /vault: ctx\.v\.address, fresh, customRpc \}/);
  const ui = fs.readFileSync(path.join(HERE, '..', 'src', 'popup.js'), 'utf8');
  assert.match(ui, /qq\.fresh \? html`<div class="note warn">This browser has not signed for this vault before/);
  // Review goes on with a check that is not finished, by itself, a bounded number of times
  assert.match(ui, new RegExp(`const Q_CONTINUE = '${Q.LOOKUP_CONTINUE}';`));
  assert.match(ui, /if \(round >= Q_ROUNDS \|\| !m\.startsWith\(Q_CONTINUE\)\) throw e;/);
  assert.match(ui, /const Q_ROUNDS = 40;/);
});

// OYS-972 (0.10.16): a made-up network read without the explorer. `chain` maps a block to its transactions,
// `executedAt` are the vault's Executed events, `createdAt` the block where the vault was created. `executed` is what
// the first event read gives (null: it fails, as the public RPC does for a range from block 0). The clock is fake:
// each request takes `ms`, and sleeping moves the clock.
function netWorld({ head = 1000, chain = {}, executed = null, executedAt = [], createdAt = -1, explorer = 'down', mark = null, ms = 0, failBlocks = null, failLogs = false } = {}) {
  const st = { clock: 0, mark, head };
  const reads = { blocks: [], logs: [], sleeps: [], saved: [] };
  const io = {
    pending: async () => [],
    executed: async () => { if (!executed) throw new Error('range too large'); return executed; },
    head: async () => BigInt(st.head),
    tx: async () => null,
    block: async (b) => {
      st.clock += ms;
      reads.blocks.push(b);
      if (failBlocks && failBlocks(b)) throw new Error('busy');
      return chain[b] || [];
    },
    executedIn: async (from, to) => {
      st.clock += ms;
      reads.logs.push(['executed', from, to]);
      if (failLogs) throw new Error('busy');
      return executedAt.filter((e) => Number(e.blockNumber) >= from && Number(e.blockNumber) <= to);
    },
    createdIn: async (from, to) => {
      st.clock += ms;
      reads.logs.push(['created', from, to]);
      if (failLogs) throw new Error('busy');
      return createdAt >= from && createdAt <= to ? [{ blockNumber: BigInt(createdAt) }] : [];
    },
    mark: async () => st.mark,
    saveMark: async (m) => { reads.saved.push(m); st.mark = m; },
    now: () => st.clock,
    sleep: async (t) => { reads.sleeps.push(t); st.clock += t; },
  };
  if (explorer === 'down') io.calls = async () => { throw Object.assign(new Error('503'), { status: 503 }); };
  return { io, reads, st };
}
const key3 = [{ nonce: 0n, blockNumber: 700n }, { nonce: 1n, blockNumber: 800n }, { nonce: 2n, blockNumber: 900n }];

test('OYS-972: with the explorer down, the vault\'s window is read block by block from the network and a reverted signature is found', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 3;
  const { input } = signedInput(v, index);
  const other = '0x00000000000000000000000000000000000000cc';
  const chain = { 840: [{ hash: '0xbeef', to: other, input }], 950: [{ hash: '0x01', to: other, input: '0x' }, { hash: '0xfeed', to: v.address, input }] };
  const w = netWorld({ chain, executed: key3 });
  const f = await Q.findPublished(w.io, lookOf(v, index));
  assert.equal(f && f.hash, '0xfeed', 'the signature sent to the vault, not the copy sent elsewhere');
  assert.equal(w.reads.blocks[0], 900 - Q.LOOKUP_MARGIN, 'from a margin before key #2 ran');
  assert.equal(w.reads.logs.length, 0, 'the events gave the window: no log search');
  assert.ok(Math.max(...w.reads.blocks) < 950 + Q.LOOKUP_RPC_BATCH, 'stops at the batch that holds it');
  // a network without an explorer is read the same way (it used to refuse)
  const none = netWorld({ chain, executed: key3, explorer: 'none' });
  assert.equal((await Q.findPublished(none.io, lookOf(v, index))).hash, '0xfeed');
  // the explorer's other refusals go the same way: unreachable, behind, a broken list, no "indexed"
  const behind = netWorld({ chain, executed: key3 });
  behind.io.calls = async () => ({ calls: [], indexed: 1000 - Q.LOOKUP_MAX_LAG - 1, next: null });
  assert.equal((await Q.findPublished(behind.io, lookOf(v, index))).hash, '0xfeed');
  const reset = netWorld({ chain, executed: key3 });
  reset.io.calls = async () => ({ calls: [], indexed: -1, next: null });
  assert.equal((await Q.findPublished(reset.io, lookOf(v, index))).hash, '0xfeed');
  const loop = netWorld({ chain, executed: key3 });
  loop.io.calls = async () => ({ calls: [], indexed: 1000, next: '7' });
  assert.equal((await Q.findPublished(loop.io, lookOf(v, index))).hash, '0xfeed');
});

test('OYS-972: no signature in the window gives null after every block, and the blocks read are remembered for the next check', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 3;
  const look = lookOf(v, index);
  const w = netWorld({ executed: key3 });
  assert.equal(await Q.findPublished(w.io, look), null);
  const start = 900 - Q.LOOKUP_MARGIN;
  assert.deepEqual(w.reads.blocks, Array.from({ length: 1000 - start + 1 }, (_, k) => start + k), 'every block of the window, once, in order');
  assert.deepEqual(w.st.mark, { index, keyHash: look.keyHash, from: start, to: 1000 - Q.LOOKUP_MARGIN }, 'the newest blocks are read again next time');
  // the next check of the same key reads only what it has not read, less the margin
  w.st.head = 1010;
  w.reads.blocks.length = 0;
  assert.equal(await Q.findPublished(w.io, look), null);
  assert.deepEqual(w.reads.blocks, Array.from({ length: 1010 - (1000 - Q.LOOKUP_MARGIN) }, (_, k) => 1000 - Q.LOOKUP_MARGIN + 1 + k));
  // a signature in a block of the margin that was read before is still found (a reorganised block)
  const { input } = signedInput(v, index);
  const again = netWorld({ executed: key3, head: 1010, chain: { 990: [{ hash: '0xfeed', to: v.address, input }] }, mark: { index, keyHash: look.keyHash, from: start, to: 1000 - Q.LOOKUP_MARGIN } });
  assert.equal((await Q.findPublished(again.io, look)).hash, '0xfeed');
});

test('OYS-972: without the events, the start of the window is searched in the logs, newest first (key #0: where the vault was created)', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const step = Q.LOOKUP_LOGS_STEP;
  // key #2: the Executed event of key #1 at block 15,000
  const w = netWorld({ head: 20000, executedAt: [{ nonce: 0n, blockNumber: 1200n }, { nonce: 1n, blockNumber: 15000n }] });
  assert.equal(await Q.findPublished(w.io, lookOf(v, 2)), null);
  assert.deepEqual(w.reads.logs, [['executed', 20000 - step + 1, 20000], ['executed', 20000 - 2 * step + 1, 20000 - step]]);
  assert.equal(w.reads.blocks[0], 15000 - Q.LOOKUP_MARGIN);
  assert.equal(w.reads.blocks.length, 20000 - (15000 - Q.LOOKUP_MARGIN) + 1);
  // key #0: from the block where the vault was created
  const c = netWorld({ head: 12000, createdAt: 7000 });
  assert.equal(await Q.findPublished(c.io, lookOf(v, 0)), null);
  assert.deepEqual(c.reads.logs, [['created', 12000 - step + 1, 12000], ['created', 12000 - 2 * step + 1, 12000 - step]]);
  assert.equal(c.reads.blocks[0], 7000 - Q.LOOKUP_MARGIN);
  // a signature of key #0 right after the vault was created is found
  const { input } = signedInput(v, 0);
  const c2 = netWorld({ head: 20000, createdAt: 7000, chain: { 7001: [{ hash: '0xfeed', to: v.address, input }] } });
  assert.equal((await Q.findPublished(c2.io, lookOf(v, 0))).hash, '0xfeed');
  // events that do not fit refuse: the current key (or a later one) already ran, or blocks that were not asked for
  const moved = netWorld({ head: 20000, executedAt: [{ nonce: 1n, blockNumber: 15000n }, { nonce: 2n, blockNumber: 19000n }] });
  await assert.rejects(Q.findPublished(moved.io, lookOf(v, 2)), (e) => e instanceof Q.LookupRefused && /event of key #2 while the vault is at key #2/.test(e.message) && /nothing was signed/.test(e.message));
  const wrong = netWorld({ head: 20000 });
  wrong.io.executedIn = async () => [{ nonce: 1n, blockNumber: 3n }];
  await assert.rejects(Q.findPublished(wrong.io, lookOf(v, 2)), /other blocks than it was asked for/);
  // nothing down to block 0: refused, and nothing is remembered
  const nothing = netWorld({ head: 12000 });
  await assert.rejects(Q.findPublished(nothing.io, lookOf(v, 1)), (e) => e instanceof Q.LookupRefused && /no Executed event of key #0/.test(e.message) && /nothing was signed/.test(e.message));
  assert.equal(nothing.st.mark, null);
  assert.equal(nothing.reads.logs.at(-1)[1], 0, 'down to block 0');
  await assert.rejects(Q.findPublished(netWorld({ head: 12000 }).io, lookOf(v, 0)), /does not show when the vault was created/);
  // logs that cannot be read: refused, with the part searched kept
  const busy = netWorld({ head: 20000, failLogs: true });
  await assert.rejects(Q.findPublished(busy.io, lookOf(v, 2)), (e) => e instanceof Q.LookupRefused && /events in blocks 15001 to 20000 could not be read/.test(e.message));
  assert.deepEqual(busy.st.mark, { index: 2, keyHash: lookOf(v, 2).keyHash, down: 20001 });
});

test('OYS-972: a long window is read over several checks, each at most LOOKUP_RPC_BUDGET_MS, without a gap', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 1;
  const look = lookOf(v, index);
  const head = 20000;
  const start = 500 - Q.LOOKUP_MARGIN;
  const w = netWorld({ head, executedAt: [{ nonce: 0n, blockNumber: 500n }] });
  const seen = new Map();
  let rounds = 0;
  let found;
  for (;;) {
    rounds++;
    w.st.clock = 0;
    w.reads.blocks.length = 0;
    try {
      found = await Q.findPublished(w.io, look);
      for (const b of w.reads.blocks) seen.set(b, (seen.get(b) || 0) + 1);
      break;
    } catch (e) {
      for (const b of w.reads.blocks) seen.set(b, (seen.get(b) || 0) + 1);
      assert.ok(e instanceof Q.LookupRefused, e.message);
      assert.ok(e.message.startsWith(Q.LOOKUP_CONTINUE), e.message);
      assert.match(e.message, /\((\d{1,3})%\)/, 'the share done, as the popup reads it');
      assert.match(e.message, /Nothing was signed yet\. Review again to continue\./);
      assert.ok(w.st.clock <= Q.LOOKUP_RPC_BUDGET_MS + 2000, 'one check stays within its time');
      assert.ok(rounds < 10);
    }
  }
  assert.equal(found, null);
  assert.ok(rounds >= 3, `${rounds} checks`);
  for (let b = start; b <= head; b++) assert.ok(seen.has(b), `block ${b} was read`);
  assert.ok([...seen.values()].every((n) => n === 1), 'no block read twice: each check goes on where the last one stopped');
  assert.deepEqual(w.st.mark, { index, keyHash: look.keyHash, from: start, to: head - Q.LOOKUP_MARGIN });
  // a signature near the head is found by a later check
  const { input } = signedInput(v, index);
  const s = netWorld({ head, executedAt: [{ nonce: 0n, blockNumber: 500n }], chain: { 19990: [{ hash: '0xfeed', to: v.address, input }] } });
  let hit = null;
  for (let r = 0; r < 10 && !hit; r++) {
    s.st.clock = 0;
    hit = await Q.findPublished(s.io, look).catch((e) => { if (!e.message.startsWith(Q.LOOKUP_CONTINUE)) throw e; return null; });
  }
  assert.equal(hit && hit.hash, '0xfeed');
});

test('OYS-972: the check through the network keeps to LOOKUP_RPC_RATE requests a second (a log search counts 10)', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  assert.ok(Q.LOOKUP_RPC_RATE <= 40 && Q.LOOKUP_RPC_BATCH <= 50 && Q.LOOKUP_LOGS_STEP <= 5000, 'within the public RPC limits (50 a second, 50 a batch, 5,000 blocks of logs)');
  const w = netWorld({ head: 3000, executedAt: [{ nonce: 0n, blockNumber: 1000n }] });
  assert.equal(await Q.findPublished(w.io, lookOf(v, 1)), null);
  const requests = w.reads.logs.length * Q.LOOKUP_LOGS_COST + w.reads.blocks.length;
  // the last batch may start at once; everything before it waited its turn
  assert.ok(w.st.clock >= ((requests - Q.LOOKUP_RPC_BATCH) / Q.LOOKUP_RPC_RATE) * 1000, `${w.st.clock} ms for ${requests} requests`);
  // a slow network is not slowed down further
  const slow = netWorld({ head: 1100, executed: key3.slice(0, 1), ms: 100 });
  assert.equal(await Q.findPublished(slow.io, lookOf(v, 1)), null);
  assert.equal(slow.reads.sleeps.length, 0);
});

test('OYS-972: what an earlier check read is used only for the same key and window, and a network behind it refuses', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 3;
  const look = lookOf(v, index);
  const start = 900 - Q.LOOKUP_MARGIN;
  // lookupMark: the same key only, and well formed
  assert.deepEqual(Q.lookupMark({ index, keyHash: look.keyHash.toUpperCase().replace('0X', '0x'), from: 5, to: 9 }, look), { index, keyHash: look.keyHash, from: 5, to: 9 });
  assert.deepEqual(Q.lookupMark({ index, keyHash: look.keyHash, from: 5, to: 4 }, look), { index, keyHash: look.keyHash, from: 5, to: 4 });
  assert.deepEqual(Q.lookupMark({ index, keyHash: look.keyHash, down: 7 }, look), { index, keyHash: look.keyHash, down: 7 });
  for (const m of [null, 'x', { index: 2, keyHash: look.keyHash, from: 5, to: 9 }, { index, keyHash: lookOf(v, 2).keyHash, from: 5, to: 9 }, { index, keyHash: '0x12', from: 5, to: 9 },
    { index, keyHash: look.keyHash, from: 5, to: 3 }, { index, keyHash: look.keyHash, from: -1, to: 9 }, { index, keyHash: look.keyHash, from: 5 }, { index, keyHash: look.keyHash, from: '5', to: 9 },
    { index, keyHash: look.keyHash, down: -1 }, { index, keyHash: look.keyHash, down: 1.5 }, { index, keyHash: look.keyHash }]) assert.equal(Q.lookupMark(m, look), null, JSON.stringify(m));
  // a mark of another key is ignored: every block is read
  const other = netWorld({ executed: key3, mark: { index: 2, keyHash: lookOf(v, 2).keyHash, from: start, to: 990 } });
  assert.equal(await Q.findPublished(other.io, look), null);
  assert.equal(other.reads.blocks[0], start);
  // a mark that starts after the window (a reorganised event) is ignored too
  const later = netWorld({ executed: key3, mark: { index, keyHash: look.keyHash, from: start + 10, to: 990 } });
  assert.equal(await Q.findPublished(later.io, look), null);
  assert.equal(later.reads.blocks[0], start);
  // one that covers the window's start is used
  const used = netWorld({ executed: key3, mark: { index, keyHash: look.keyHash, from: start - 5, to: 950 } });
  assert.equal(await Q.findPublished(used.io, look), null);
  assert.equal(used.reads.blocks[0], 951);
  // the network says its head is below what was read before: refused
  const lagging = netWorld({ executed: key3, head: 940, mark: { index, keyHash: look.keyHash, from: start, to: 950 } });
  await assert.rejects(Q.findPublished(lagging.io, look), (e) => e instanceof Q.LookupRefused && /the RPC is behind/.test(e.message) && /nothing was signed/.test(e.message));
  // a mark that cannot be read or saved only costs time
  const broken = netWorld({ executed: key3 });
  broken.io.mark = async () => { throw new Error('storage'); };
  broken.io.saveMark = async () => { throw new Error('storage'); };
  assert.equal(await Q.findPublished(broken.io, look), null);
});

test('OYS-972: a block that cannot be read is tried once more, then refused, with the blocks read before it kept', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 3;
  const look = lookOf(v, index);
  const start = 900 - Q.LOOKUP_MARGIN;
  const w = netWorld({ executed: key3, failBlocks: (b) => b === 900 });
  await assert.rejects(Q.findPublished(w.io, look), (e) => e instanceof Q.LookupRefused
    && new RegExp(`Blocks ${start + 3 * Q.LOOKUP_RPC_BATCH} to ${start + 4 * Q.LOOKUP_RPC_BATCH - 1} could not be read\\.`).test(e.message)
    && /The explorer could not be reached\./.test(e.message) && /nothing was signed/.test(e.message));
  assert.ok(w.reads.sleeps.includes(2000), 'once more after a pause');
  assert.deepEqual(w.st.mark, { index, keyHash: look.keyHash, from: start, to: start + 3 * Q.LOOKUP_RPC_BATCH - 1 });
  // a busy moment passes
  let once = true;
  const t = netWorld({ executed: key3, failBlocks: (b) => { if (b === 900 && once) { once = false; return true; } return false; } });
  assert.equal(await Q.findPublished(t.io, look), null);
  // a block without its transactions is not an empty block
  const odd = netWorld({ executed: key3 });
  odd.io.block = async () => null;
  await assert.rejects(Q.findPublished(odd.io, look), /could not be read/);
});

test('OYS-972: the explorer is still used first, its answer is remembered, and the hard refusals stay', async () => {
  const v = Q.vaultOf(ABANDON, 69798, GENESIS);
  const index = 3;
  const look = lookOf(v, index);
  const rows = [];
  for (let i = 0; i < 50; i++) rows.push({ hash: hx(i), block: 1000 - i, method: '0x', to: v.address });
  const w = lookupWorld({ rows, executed: key3 });
  const saved = [];
  Object.assign(w.io, { executedIn: async () => [], createdIn: async () => [], saveMark: async (m) => { saved.push(m); } });
  assert.equal(await Q.findPublished(w.io, look), null);
  assert.equal(w.reads.blocks.length, 0, 'no block read: the explorer answered');
  assert.deepEqual(saved, [{ index, keyHash: look.keyHash, from: 900 - Q.LOOKUP_MARGIN, to: 1000 - Q.LOOKUP_MARGIN }]);
  // more than LOOKUP_MAX_CALLS execute calls (a flooded vault): the wallet goes on through the network by itself
  const { input } = signedInput(v, 1);
  const ex = [];
  for (let i = 0; i < Q.LOOKUP_MAX_CALLS + 1; i++) ex.push({ hash: hx(i), block: 100000 - i, method: Q.EXECUTE_SELECTOR, to: v.address });
  const flood = lookupWorld({ rows: ex, head: 100000, indexed: 100000, blocks: { 99990: [{ hash: '0xfeed', to: v.address, input }] } });
  let clock = 0;
  Object.assign(flood.io, { now: () => clock, sleep: async (t) => { clock += t; }, executed: async () => { throw new Error('range too large'); }, executedIn: async (a, b) => (a <= 99000 && b >= 99000 ? [{ nonce: 0n, blockNumber: 99000n }] : []), createdIn: async () => [] });
  assert.equal((await Q.findPublished(flood.io, lookOf(v, 1))).hash, '0xfeed');
  // what the network itself says wrongly is never routed around
  const net = netWorld({ executed: [...key3.slice(0, 2), { nonce: 2n, blockNumber: 5000n }] });
  await assert.rejects(Q.findPublished(net.io, look), (e) => e instanceof Q.LookupRefused && /blocks it does not have/.test(e.message));
  const nohead = netWorld({ executed: key3 });
  nohead.io.head = async () => 'x';
  await assert.rejects(Q.findPublished(nohead.io, look), /did not say which block is the latest/);
  // the explorer's own answer still decides when it can be used: a signature it lists is found there
  const { input: in3 } = signedInput(v, index);
  const listed = lookupWorld({ rows: [{ hash: hx(7), block: 950, method: Q.EXECUTE_SELECTOR, to: v.address }], txs: { [hx(7)]: { to: v.address, input: in3 } }, executed: key3 });
  Object.assign(listed.io, { executedIn: async () => [], createdIn: async () => [] });
  assert.equal((await Q.findPublished(listed.io, look)).hash, hx(7));
});

test('QV-4, QV-5, QV-7: the screens claim no verified contract, name the vault network, and Switch says Mainnet', () => {
  const ui = fs.readFileSync(path.join(HERE, '..', 'src', 'popup.js'), 'utf8');
  const screen = ui.slice(ui.indexOf('  quantum: () => {'), ui.indexOf('  quantumSend: () => {'));
  assert.ok(screen.length > 1000);
  assert.doesNotMatch(screen, /contract is verified|(?<!un)verified on the explorer|is verified/i);
  assert.match(screen, /It has been audited internally; an external audit will be commissioned once funding is available\. Your vault may show as unverified on the explorer/);
  assert.doesNotMatch(ui, /not audited|has not been audited|no independent security audit/i, 'the audit wording of the fix-all of 24 Dec 2026');
  assert.match(screen, /Switch to \$\{esc\(netNm\('mainnet'\)\)\}/);
  assert.match(screen, /\(Mainnet\), where the vault is a trial/);
  assert.match(screen, /uses real OYS/);
  assert.match(screen, /\$\{q\.networkName\} only/);
  assert.match(screen, /coins sent to it on another network are lost/);
  // the ordinary Send refuses the user's own vault on a network where it does not exist
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const build = bg.slice(bg.indexOf('async function buildSend('), bg.indexOf('async function buildSend(') + 3000);
  assert.match(build, /const home = await ownVaultElsewhere\(n, to\);/, 'no catch: a send that cannot be checked is not sent (QR7)');
  assert.match(build, /That is your quantum vault on \$\{home\.name\}/);
  const own = bg.slice(bg.indexOf('async function ownVaultElsewhere('), bg.indexOf('async function ownVaultElsewhere(') + 900);
  assert.match(own, /home && home\.id !== n\.id/, 'compared by chain id (QR7)');
  const map = bg.slice(bg.indexOf('function ownVaultMap('), bg.indexOf('function ownVaultMap(') + 1200);
  assert.match(map, /derivationsFor\(k, QUANTUM_NETWORKS\[k\]\.genesis\)/);
  assert.match(map, /if \(ownVaults\.key !== key\)/, 'derived once per set of phrases');
  // a site's transaction (and the recipient of a token transfer in it) is checked too
  assert.match(bg, /await ownVaultInTx\(netOf\(l\), tx\);\n\s+out = \{ result: await sendFrom\(account, netOf\(l\), tx, maxFee, at\) \};/);
});

test('QV-9: a new RPC for a vault network checks its genesis again', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const g = bg.slice(bg.indexOf('async function quantumGenesis('), bg.indexOf('async function quantumGenesis(') + 900);
  assert.match(g, /\$\{n\.key\}\|\$\{n\.rpc\}/, 'the check is remembered per network AND per RPC');
});

// ---- review of 0.10.8 (audit/continuous-20261222/wallet-0.10.8-review.md): QR6, QR12 ----

test('QR6: a failed dry run refuses on a vault revert, and is only skipped when the RPC cannot run it', async () => {
  const { ContractFunctionRevertedError, ContractFunctionExecutionError, encodeErrorResult } = await import('viem');
  const reverted = (errorName) => {
    const data = encodeErrorResult({ abi: Q.VAULT_ABI, errorName });
    const cause = new ContractFunctionRevertedError({ abi: Q.VAULT_ABI, data, functionName: 'execute' });
    return new ContractFunctionExecutionError(cause, { abi: Q.VAULT_ABI, functionName: 'execute', args: [] });
  };
  assert.deepEqual(Q.dryRunVerdict(reverted('BadSignature')), { ran: false, why: 'ignored' });
  assert.match(Q.dryRunVerdict(reverted('NotEnoughGas')).refuse, /enough gas.*Nothing was signed/);
  assert.match(Q.dryRunVerdict(reverted('ZeroKey')).refuse, /Nothing was signed/);
  // a plain revert (the call from the vault failed) also refuses
  const plain = new ContractFunctionExecutionError(new ContractFunctionRevertedError({ abi: Q.VAULT_ABI, functionName: 'execute', message: 'x' }), { abi: Q.VAULT_ABI, functionName: 'execute', args: [] });
  assert.ok(Q.dryRunVerdict(plain).refuse);
  // no override support, a timeout: skipped, and the wallet says so
  assert.deepEqual(Q.dryRunVerdict(new Error('state override not supported')), { ran: false, why: 'unsupported' });
  assert.deepEqual(Q.dryRunVerdict(undefined), { ran: false, why: 'unsupported' });
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  assert.match(bg, /const verdict = dryRunVerdict\(e\);\s*if \(verdict\.refuse\) throw new Error\(verdict\.refuse\);/);
  assert.match(bg, /dryRun: quantumDryRunSkipped\.get\(n\.rpc\) \|\| 'ran'/);
});

test('QR12: every input of the first derivation is pinned in its entry, and gives the released vaults', () => {
  const d = Q.DERIVATIONS[Q.DERIVATIONS.length - 1];
  assert.equal(d.masterTag, 'OysBio Quantum Vault master v2');
  assert.equal(d.saltTag, 'OysBio Quantum Vault salt v1');
  assert.equal(d.createx, '0xba5Ed099633D3B313e4D5F7bdc1305d3c28ba5Ed');
  assert.equal(d.vaultIndex, 0);
  assert.equal(Q.createxSalt(0), '0x000000000000000000000000000000000000000001000000000000000000000000'.slice(0, 66));
  // another salt tag or deployer in a new entry gives another vault, and the old entry is untouched
  const t = Q.vaultOf(ABANDON, 69798, GENESIS);
  assert.notEqual(Q.vaultOf(ABANDON, 69798, GENESIS, 0, { ...d, saltTag: 'other' }).address, t.address);
  assert.notEqual(Q.vaultOf(ABANDON, 69798, GENESIS, 0, { ...d, createx: '0x00000000000000000000000000000000000000cc' }).address, t.address);
  assert.equal(Q.vaultOf(ABANDON, 69798, GENESIS, 0, d).address, t.address);
  const src = fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'quantum.js'), 'utf8');
  assert.doesNotMatch(src, /derivation\.id === /, 'masterOf no longer picks its tag by the entry id');
});

test('SC3: the wallet signs no vault execute with calldata above 32 KB', async () => {
  const { callDataCheck, MAX_CALL_DATA } = await import('../src/core/quantum.js');
  assert.equal(MAX_CALL_DATA, 32768);
  assert.doesNotThrow(() => callDataCheck('0x'));
  assert.doesNotThrow(() => callDataCheck(`0x${'ab'.repeat(MAX_CALL_DATA)}`));
  assert.throws(() => callDataCheck(`0x${'ab'.repeat(MAX_CALL_DATA + 1)}`), /larger than 32 KB.*Nothing was signed/);
  assert.throws(() => callDataCheck('0xabc'), /not valid/);
  const bg = fs.readFileSync(new URL('../src/background.js', import.meta.url), 'utf8');
  const sign = bg.slice(bg.indexOf('async function quantumSign('));
  assert.ok(sign.indexOf('callDataCheck(call.data)') > 0 && sign.indexOf('callDataCheck(call.data)') < sign.indexOf('messageHash('), 'checked before the message is hashed and signed');
});
