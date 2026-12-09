// The quantum vault in the wallet (0.7.3): the same scheme as contracts/src/OysBioQuantumVault.sol, keys from the
// recovery phrase, the vault address through CreateX, and the one-key-one-message journal rule.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { keccak256, concat, pad, toHex, getContractAddress } from 'viem';
import * as Q from '../src/core/quantum.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CODE = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'quantum-vault-code.json'), 'utf8'));
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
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

test('the creation code is the verified OysBioQuantumVault 0.1.0 (pinned; equal to the artifact in the chain repository)', () => {
  assert.equal(CODE.version, '0.1.0');
  assert.equal(CODE.compiler, 'v0.8.38+commit.1835d247');
  assert.equal(crypto.createHash('sha256').update(CODE.bytecode).digest('hex'), CODE.bytecodeSha256);
  assert.equal(CODE.bytecodeSha256, '41ef6c0ee92d0db764f195b8b8d0b988d6e83ca50e7f9ad3eac208d9431251a9');
  const art = path.join(HERE, '..', '..', 'contracts', 'artifacts', 'OysBioQuantumVault.json');
  if (fs.existsSync(art)) assert.equal(JSON.parse(fs.readFileSync(art, 'utf8')).bytecode, CODE.bytecode);
});

test('keys come from the recovery phrase, one master per network; the address is what CreateX gives on the testnet', () => {
  const a = Q.vaultOf(ABANDON, 69798);
  const b = Q.vaultOf(ABANDON, 69798);
  assert.equal(a.master, b.master);
  assert.equal(a.address, b.address);
  // checked against CreateX on OysBio Chain Testnet (eth_call of deployCreate2), 9 Dec 2026
  assert.equal(a.address, '0xe21E4b482293c21C65447309FBcE6f0120aF15cC');
  const main = Q.vaultOf(ABANDON, 69797);
  assert.notEqual(main.master, a.master, 'a key is never shared between the vaults of two networks');
  assert.notEqual(main.salt, a.salt);
  assert.notEqual(main.address, a.address);
  const other = Q.vaultOf('legal winner thank year wave sausage worth useful legal winner thank yellow', 69798);
  assert.notEqual(other.address, a.address);
  assert.notEqual(Q.vaultOf(ABANDON, 69798, 1).address, a.address, 'a second vault index gives another vault');
});

test('CREATE2 through CreateX: zero-address salt bound to the chain, as CreateX._guard computes it', () => {
  const s = Q.createxSalt(0);
  assert.match(s, /^0x0{40}010{22}$/);
  assert.equal(Q.guardedSalt(69798), keccak256(concat([pad(toHex(69798n), { size: 32 }), s])));
  const v = Q.vaultOf(ABANDON, 69798);
  assert.equal(v.address, getContractAddress({ opcode: 'CREATE2', from: Q.CREATEX, salt: Q.guardedSalt(69798), bytecodeHash: keccak256(v.initCode) }));
  assert.ok(v.initCode.startsWith(CODE.bytecode), 'the init code is the pinned creation code with its arguments');
  assert.equal(v.initCode.length, CODE.bytecode.length + 128);
});

test('journal: a key signs one message; the same one again is a resend, another one is refused', () => {
  const j = {};
  assert.equal(Q.journalCheck(j, 4, '0xaa'), 'new');
  j[4] = { m: '0xAA' };
  assert.equal(Q.journalCheck(j, 4, '0xaa'), 'same');
  assert.throws(() => Q.journalCheck(j, 4, '0xbb'), /already signed another transfer/);
  assert.equal(Q.journalCheck(j, 5, '0xbb'), 'new');
});

test('only the testnet offers the vault (not audited)', () => {
  assert.deepEqual(Object.keys(Q.QUANTUM_NETWORKS), ['testnet']);
});

test('the vault secret never reaches the popup: the background answers with public fields only', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8');
  const info = bg.slice(bg.indexOf('async quantumInfo()'), bg.indexOf('async quantumCreate('));
  assert.ok(info.length > 200);
  assert.doesNotMatch(info, /master|initCode:|salt:/, 'quantumInfo returns no master, salt or init code');
  const popup = fs.readFileSync(path.join(HERE, '..', 'src', 'popup.js'), 'utf8');
  assert.doesNotMatch(popup, /\.master\b/);
});
