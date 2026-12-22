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
