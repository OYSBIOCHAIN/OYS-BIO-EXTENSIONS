// OYS-1105 (wallet 0.10.10): OysBioQuantumVault 0.2.0 is prepared behind the deployed-address check. Deployed nowhere
// yet, so every network keeps creating vaults of 0.1.1; a pinned reference vault makes 0.2.0 the first derivation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { keccak256 } from 'viem';
import * as Q from '../src/core/quantum.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V2 = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'quantum-vault-v2-code.json'), 'utf8'));
const V1 = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'quantum-vault-code.json'), 'utf8'));
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const G = Q.QUANTUM_NETWORKS;

test('OYS-1105: the creation code of 0.2.0 is pinned and equals the artifact in the chain repository', () => {
  assert.equal(V2.contract, 'OysBioQuantumVaultV2');
  assert.equal(V2.version, '0.2.0');
  assert.equal(V2.compiler, V1.compiler);
  assert.equal(crypto.createHash('sha256').update(V2.bytecode).digest('hex'), V2.bytecodeSha256);
  assert.equal(V2.bytecodeSha256, '92cd4ce1f1d9c783267fcef413ff597665a93081c79ebd1522fd4b751a63cc03');
  assert.deepEqual(V2.constructor, V1.constructor, 'the same constructor (salt_, keyHash_)');
  const art = path.join(HERE, '..', '..', 'contracts', 'artifacts', 'OysBioQuantumVaultV2.json');
  if (fs.existsSync(art)) {
    const a = JSON.parse(fs.readFileSync(art, 'utf8'));
    assert.equal(a.bytecode, V2.bytecode);
    assert.equal(a.sourceSha256, V2.sourceSha256);
    const v1 = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'contracts', 'artifacts', 'OysBioQuantumVault.json'), 'utf8'));
    assert.deepEqual(a.abi.find((x) => x.name === 'execute'), v1.abi.find((x) => x.name === 'execute'), 'the same execute: the wallet signs for both alike');
  }
});

test('OYS-1105: deployed nowhere yet, so both networks keep only the derivations of 0.1.1 and the old DERIVATIONS list', () => {
  assert.deepEqual(Q.VAULT_V2.deployed, { mainnet: null, testnet: null });
  assert.equal(Q.v2Reference('mainnet'), null);
  assert.equal(Q.v2Reference('testnet'), null);
  for (const k of ['mainnet', 'testnet']) assert.deepEqual(Q.derivationsFor(k, G[k].genesis).map((d) => d.id), Q.DERIVATIONS.map((d) => d.id));
  assert.ok(!Q.DERIVATIONS.some((d) => d.id === Q.VAULT_V2.id), 'not added to DERIVATIONS before it is deployed');
  assert.match(Q.v2CodeProblem('testnet', '0x60806040'), /not deployed on this network/);
});

test('OYS-1105: with a pinned reference vault 0.2.0 comes first on that network only, with its own keys and address', () => {
  const runtime = '0x6080604052' + 'ab'.repeat(40);
  const v2 = { ...Q.VAULT_V2, deployed: { mainnet: null, testnet: { address: '0x' + '12'.repeat(20), runtimeCodeKeccak: keccak256(runtime) } } };
  assert.deepEqual(Q.derivationsFor('testnet', G.testnet.genesis, v2).map((d) => d.id), [v2.id, ...Q.DERIVATIONS.map((d) => d.id)]);
  assert.deepEqual(Q.derivationsFor('mainnet', G.mainnet.genesis, v2).map((d) => d.id), Q.DERIVATIONS.map((d) => d.id));
  assert.deepEqual(Q.derivationsFor('testnet', '0x' + '01'.repeat(32), v2), []);
  const a = Q.vaultOf(ABANDON, 69798, G.testnet.genesis, 0, v2);
  const b = Q.vaultOf(ABANDON, 69798, G.testnet.genesis, 0, Q.DERIVATIONS[0]);
  assert.notEqual(a.address, b.address);
  assert.notEqual(a.master, b.master, 'its own master tag: a one-time key never signs for both vaults');
  assert.notEqual(a.salt, b.salt);
  // the code check before a creation
  assert.equal(Q.v2CodeProblem('testnet', runtime, v2), null);
  assert.match(Q.v2CodeProblem('testnet', runtime + '00', v2), /does not have the pinned code/);
  assert.match(Q.v2CodeProblem('testnet', '0x', v2), /does not have the pinned code/);
  assert.match(Q.v2CodeProblem('mainnet', runtime, v2), /not deployed/);
  // a malformed pin counts as none
  assert.equal(Q.v2Reference('testnet', { ...v2, deployed: { testnet: { address: 'nope', runtimeCodeKeccak: keccak256(runtime) } } }), null);
});

test('OYS-1105: the background checks the reference vault before it creates a vault of 0.2.0', () => {
  const bg = fs.readFileSync(path.join(HERE, '..', 'src', 'background.js'), 'utf8').replace(/\r\n/g, '\n');
  const create = bg.slice(bg.indexOf('async quantumCreate('), bg.indexOf('async quantumQuote('));
  assert.ok(create.indexOf('v.derivation === VAULT_V2.id') > 0 && create.indexOf('v.derivation === VAULT_V2.id') < create.indexOf("functionName: 'deployCreate2'"));
  assert.match(create, /v2CodeProblem\(n\.key, ref \? await c\.getCode\(\{ address: ref\.address \}\) : null\)/);
});

test('OYS-1105: the chain repository has no deployment of 0.2.0 that the wallet misses (full project)', (t) => {
  const chain = path.join(HERE, '..', '..', 'chain');
  if (!fs.existsSync(chain)) return t.skip('the chain repository is not next to the wallet (public clone)');
  for (const k of ['mainnet', 'testnet']) {
    const f = path.join(chain, k, 'contracts.json');
    if (!fs.existsSync(f)) continue;
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    const c = j.contracts || j;
    const dep = c.OysBioQuantumVaultV2;
    if (!dep) assert.equal(Q.VAULT_V2.deployed[k], null, `${k}: not deployed, not pinned`);
    else {
      assert.equal(String(Q.VAULT_V2.deployed[k]?.address).toLowerCase(), String(dep.address).toLowerCase(), `${k}: deployed, so pinned`);
      assert.equal(Q.VAULT_V2.deployed[k].runtimeCodeKeccak, dep.runtimeCodeKeccak);
    }
  }
});
