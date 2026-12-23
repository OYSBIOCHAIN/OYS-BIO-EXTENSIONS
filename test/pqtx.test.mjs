// Byte parity of the wallet's hybrid transactions (src/core/pqtx.js) with the Go node (branch lab/pq-accounts,
// cmd/oysbio-pqtxlab vectors). test/pqtx-go-vectors.json is written by `oysbio-pqtxlab vectors -out`; with PQ_JS_OUT set
// the test also writes hedged wallet transactions that `oysbio-pqtxlab vectors -check` verifies in Go.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa';
import { bytesToHex, hexToBytes } from 'viem';
import {
  pqSeed, pqKey, ecdsaKey, addressOf, pqContext, signPQTx, parsePQTx, pqVerify, pqExtraGas, serializePQTx,
  PQ_PUBLIC_KEY_SIZE, PQ_SIGNATURE_SIZE,
} from '../src/core/pqtx.js';

const V = JSON.parse(readFileSync(new URL('./pqtx-go-vectors.json', import.meta.url), 'utf8'));
const ZERO = new Uint8Array(32);
const lc = (h) => h.toLowerCase();

test('ML-DSA-44 seed, key and deterministic signature are byte-identical to Go', () => {
  assert.ok(V.cases.length >= 18);
  for (const c of V.cases) {
    const where = `chain ${c.chainId} index ${c.index} v${c.version}`;
    assert.equal(pqSeed(V.mnemonic, c.chainId, V.genesisHash, c.index, c.version), lc(c.xi), `xi ${where}`);
    const k = pqKey(V.mnemonic, c.chainId, V.genesisHash, c.index, c.version);
    assert.equal(k.publicKey.length, PQ_PUBLIC_KEY_SIZE);
    assert.equal(bytesToHex(k.publicKey), lc(c.publicKey), `public key ${where}`);
    const sig = ml_dsa44.sign(k.secretKey, hexToBytes(c.message), pqContext(c.chainId), ZERO);
    assert.equal(sig.length, PQ_SIGNATURE_SIZE);
    assert.equal(bytesToHex(sig), lc(c.sigDeterministic), `deterministic signature ${where}`);
    assert.ok(ml_dsa44.verify(hexToBytes(c.publicKey), hexToBytes(c.message), hexToBytes(c.sigDeterministic), pqContext(c.chainId)));
    assert.equal(addressOf(ecdsaKey(V.mnemonic, c.index)), c.address, `address ${where}`);
  }
});

test('the context separates chains: a signature for one chain id fails on another', () => {
  const c = V.cases[0];
  assert.ok(!ml_dsa44.verify(hexToBytes(c.publicKey), hexToBytes(c.message), hexToBytes(c.sigDeterministic), pqContext(c.chainId + 1)));
});

function keysFor(t) {
  return {
    key: pqKey(V.mnemonic, t.chainId, V.genesisHash, t.index, t.version),
    newKey: t.rotate ? pqKey(V.mnemonic, t.chainId, V.genesisHash, t.index, t.newVersion) : null,
    ecdsa: ecdsaKey(V.mnemonic, t.index),
  };
}

test('Go transactions decode in the wallet: fields, sender, hash, ML-DSA signatures, extra gas', () => {
  for (const t of V.txs) {
    const p = parsePQTx(t.raw);
    assert.equal(p.from, t.from, `${t.name} sender`);
    assert.equal(p.hash, lc(t.hash), `${t.name} hash`);
    const { key } = keysFor(t);
    assert.ok(pqVerify(p.tx, key.publicKey), `${t.name} ML-DSA verify`);
    if (t.enrol) assert.equal(p.tx.pqPublicKey, bytesToHex(key.publicKey));
    assert.equal(pqExtraGas(p.tx), BigInt(t.extraGas), `${t.name} extra gas`);
    assert.equal(serializePQTx(p.tx), lc(t.raw), `${t.name} re-encodes to the same bytes`);
  }
});

test('wallet signing with rnd = 0 gives the same raw bytes as Go (ML-DSA deterministic + RFC 6979)', () => {
  for (const t of V.txs) {
    const { tx } = parsePQTx(t.raw, { verify: false });
    const { key, newKey, ecdsa } = keysFor(t);
    const base = { ...tx, pqPublicKey: undefined, pqNewPublicKey: undefined, pqSignature: undefined, pqNewSignature: undefined };
    const s = signPQTx(base, { key, enrol: t.enrol, newKey, ecdsa, random: ZERO });
    assert.equal(s.raw, lc(t.raw), `${t.name} raw`);
    assert.equal(s.hash, lc(t.hash), `${t.name} hash`);
    assert.equal(s.from, t.from);
  }
});

test('hedged wallet signatures verify, and a flipped bit or a wrong key is refused', () => {
  const out = [];
  for (const t of V.txs) {
    const { tx } = parsePQTx(t.raw, { verify: false });
    const { key, newKey, ecdsa } = keysFor(t);
    const s = signPQTx(tx, { key, enrol: t.enrol, newKey, ecdsa });
    assert.notEqual(s.raw, lc(t.raw), 'hedged signing differs from the deterministic one');
    const p = parsePQTx(s.raw);
    assert.equal(p.from, t.from);
    assert.ok(pqVerify(p.tx, key.publicKey));
    const bad = hexToBytes(p.tx.pqSignature);
    bad[100] ^= 1;
    assert.ok(!pqVerify({ ...p.tx, pqSignature: bytesToHex(bad) }, key.publicKey));
    const other = pqKey(V.mnemonic, t.chainId, V.genesisHash, t.index + 1);
    assert.ok(!pqVerify(p.tx, other.publicKey));
    out.push({ ...t, raw: s.raw, hash: s.hash, from: s.from });
  }
  if (process.env.PQ_JS_OUT) writeFileSync(process.env.PQ_JS_OUT, JSON.stringify({ mnemonic: V.mnemonic, genesisHash: V.genesisHash, cases: [], txs: out }, null, 1));
});
