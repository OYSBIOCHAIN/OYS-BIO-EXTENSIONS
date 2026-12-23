// OysBio hybrid accounts (wallet 0.10.15, shown only where the network's fork is active): transactions of type 0x50 signed with both an ML-DSA-44 key
// and the ordinary secp256k1 key of the account. The node side is docs/hybrid-pq-accounts.md in the chain repo and
// branch lab/pq-accounts of the node; test/pqtx.test.mjs checks byte parity with the Go node.
//
//   seed = BIP-39 seed of the phrase (no passphrase), as for the ordinary accounts
//   xi   = keccak256(abi.encode("OysBio PQ account v1", seed, chainId, genesisHash, accountIndex))
//   key  = ML-DSA-44.KeyGen(xi)                  (FIPS 204 deterministic key generation from 32 bytes)
//
// accountIndex is the index of the BIP-44 account m/44'/60'/0'/0/i. The ML-DSA key comes from the seed through hashes
// only, so breaking the elliptic-curve key of an account does not reveal it.
//
// Transaction (EIP-2718 type 0x50):
//   0x50 || rlp([chainId, nonce, maxPriorityFeePerGas, maxFeePerGas, gas, to, value, data, accessList,
//                pqPublicKey, pqNewPublicKey, pqNewSignature, pqSignature, yParity, r, s])
//   ML-DSA signs  keccak256(0x50 || rlp([chainId ... accessList, pqPublicKey, pqNewPublicKey]))
//                 with the context "oysbio-pqtx-v1/<chainId>"
//   secp256k1 signs keccak256(0x50 || rlp([chainId ... pqNewSignature, pqSignature])), so it covers the ML-DSA part.
// pqPublicKey is set only on enrolment; pqNewPublicKey/pqNewSignature only on rotation (the new key also signs).
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa';
import { secp256k1 } from '@noble/curves/secp256k1';
import { mnemonicToSeedSync } from '@scure/bip39';
import { HDKey } from '@scure/bip32';
import { randomBytes } from '@noble/hashes/utils';
import { concat, encodeAbiParameters, fromRlp, getAddress, hexToBytes, bytesToHex, keccak256, toHex, toRlp, stringToBytes } from 'viem';

export const PQ_TX_TYPE = 0x50;
export const PQ_TAG = 'OysBio PQ account v1';
/** Tag of key version n (rotation moves to version n+1). */
export const pqTag = (version = 1) => `OysBio PQ account v${BigInt(version)}`;
export const PQ_PUBLIC_KEY_SIZE = 1312;
export const PQ_SIGNATURE_SIZE = 2420;

const hex = (b) => (typeof b === 'string' ? b : bytesToHex(b));
const bytes = (h) => (h instanceof Uint8Array ? h : hexToBytes(h));
const num = (v) => {
  const n = BigInt(v ?? 0);
  if (n < 0n) throw new Error('negative number');
  return n === 0n ? '0x' : toHex(n);
};
const opt = (b) => (b && bytes(b).length ? hex(b) : '0x');

/** xi, the 32-byte ML-DSA-44 seed of an account (see the header); version: key version (1, then n+1 per rotation). */
export function pqSeed(mnemonic, chainId, genesisHash, accountIndex = 0, version = 1) {
  return pqSeedFrom(bip39Seed(mnemonic), chainId, genesisHash, accountIndex, version);
}

/** The BIP-39 seed of a phrase (no passphrase), as hex: the slow part of making a key, which a cache can keep. */
export const bip39Seed = (mnemonic) => toHex(mnemonicToSeedSync(String(mnemonic)));

/** xi from a BIP-39 seed already made (bip39Seed). */
export function pqSeedFrom(seed, chainId, genesisHash, accountIndex = 0, version = 1) {
  return keccak256(encodeAbiParameters(
    [{ type: 'string' }, { type: 'bytes' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint256' }],
    [pqTag(version), seed, BigInt(chainId), genesisHash, BigInt(accountIndex)],
  ));
}

/** The ML-DSA-44 key of an account: { xi, publicKey, secretKey } (Uint8Array keys). */
export function pqKey(mnemonic, chainId, genesisHash, accountIndex = 0, version = 1) {
  return pqKeyFromSeed(bip39Seed(mnemonic), chainId, genesisHash, accountIndex, version);
}

/** The same key from a BIP-39 seed already made (bip39Seed). */
export function pqKeyFromSeed(seed, chainId, genesisHash, accountIndex = 0, version = 1) {
  const xi = pqSeedFrom(seed, chainId, genesisHash, accountIndex, version);
  return { xi, ...ml_dsa44.keygen(hexToBytes(xi)) };
}

/** The secp256k1 private key of the same account (m/44'/60'/0'/0/i), as the wallet's ordinary accounts. */
export function ecdsaKey(mnemonic, accountIndex = 0) {
  const root = HDKey.fromMasterSeed(mnemonicToSeedSync(String(mnemonic)));
  return root.derive(`m/44'/60'/0'/0/${accountIndex}`).privateKey;
}

export const pqContext = (chainId) => stringToBytes(`oysbio-pqtx-v1/${BigInt(chainId)}`);

function accessList(list = []) {
  return list.map((e) => [getAddress(e.address).toLowerCase(), (e.storageKeys || []).map(hex)]);
}

function head(tx) {
  return [
    num(tx.chainId), num(tx.nonce), num(tx.maxPriorityFeePerGas), num(tx.maxFeePerGas), num(tx.gas),
    tx.to ? getAddress(tx.to).toLowerCase() : '0x', num(tx.value), opt(tx.data), accessList(tx.accessList),
  ];
}

const typed = (fields) => concat([toHex(PQ_TX_TYPE, { size: 1 }), toRlp(fields)]);

/** Hash signed by ML-DSA (and by the new key on rotation). */
export function pqSigningHash(tx) {
  return keccak256(typed([...head(tx), opt(tx.pqPublicKey), opt(tx.pqNewPublicKey)]));
}

/** Hash signed by secp256k1: every field, the ML-DSA signatures included. */
export function pqSecpHash(tx) {
  return keccak256(typed([...head(tx), opt(tx.pqPublicKey), opt(tx.pqNewPublicKey), opt(tx.pqNewSignature), opt(tx.pqSignature)]));
}

/** Raw transaction (0x50 || rlp), as eth_sendRawTransaction takes it. */
export function serializePQTx(tx) {
  return typed([
    ...head(tx), opt(tx.pqPublicKey), opt(tx.pqNewPublicKey), opt(tx.pqNewSignature), opt(tx.pqSignature),
    num(tx.yParity), num(tx.r), num(tx.s),
  ]);
}

/**
 * Signs a hybrid transaction. key: ML-DSA key of the account ({ secretKey, publicKey }); enrol: carry its public key;
 * newKey: rotate to this key; ecdsa: secp256k1 private key. random: 32 bytes for ML-DSA (omit: fresh randomness,
 * hedged signing as in the node; zeros give the deterministic variant used by the parity vectors). Note: noble's own
 * sign() is deterministic when random is omitted, so this function always passes random explicitly.
 * Returns { raw, hash, from, tx }.
 */
export function signPQTx(tx, { key, enrol = false, newKey = null, ecdsa, random }) {
  const t = { ...tx, pqPublicKey: enrol ? hex(key.publicKey) : '0x', pqNewPublicKey: newKey ? hex(newKey.publicKey) : '0x' };
  const h = hexToBytes(pqSigningHash(t));
  const ctx = pqContext(t.chainId);
  const rnd = () => (random ? bytes(random) : randomBytes(32));
  t.pqSignature = hex(ml_dsa44.sign(key.secretKey, h, ctx, rnd()));
  t.pqNewSignature = newKey ? hex(ml_dsa44.sign(newKey.secretKey, h, ctx, rnd())) : '0x';
  const sig = secp256k1.sign(hexToBytes(pqSecpHash(t)).slice(), bytes(ecdsa), { lowS: true });
  t.yParity = sig.recovery;
  t.r = sig.r;
  t.s = sig.s;
  const raw = serializePQTx(t);
  return { raw, hash: keccak256(raw), from: addressOf(ecdsa), tx: t };
}

export function addressOf(ecdsaPriv) {
  const pub = secp256k1.getPublicKey(bytes(ecdsaPriv), false);
  return getAddress(`0x${keccak256(pub.slice(1)).slice(-40)}`);
}

/** Decodes a raw hybrid transaction; checks both signatures when verify is true. Returns the fields and the sender. */
export function parsePQTx(raw, { verify = true } = {}) {
  const b = bytes(raw);
  if (b[0] !== PQ_TX_TYPE) throw new Error(`not a type 0x50 transaction (type ${b[0]})`);
  const f = fromRlp(bytesToHex(b.slice(1)), 'hex');
  if (f.length !== 16) throw new Error(`type 0x50 with ${f.length} fields, want 16`);
  const big = (x) => (x === '0x' ? 0n : BigInt(x));
  const tx = {
    chainId: big(f[0]), nonce: big(f[1]), maxPriorityFeePerGas: big(f[2]), maxFeePerGas: big(f[3]), gas: big(f[4]),
    to: f[5] === '0x' ? null : getAddress(f[5]), value: big(f[6]), data: f[7],
    accessList: f[8].map(([address, storageKeys]) => ({ address: getAddress(address), storageKeys })),
    pqPublicKey: f[9], pqNewPublicKey: f[10], pqNewSignature: f[11], pqSignature: f[12],
    yParity: Number(big(f[13])), r: big(f[14]), s: big(f[15]),
  };
  const out = { tx, hash: keccak256(raw) };
  const sig = new secp256k1.Signature(tx.r, tx.s).addRecoveryBit(tx.yParity);
  const pub = sig.recoverPublicKey(hexToBytes(pqSecpHash(tx)).slice()).toRawBytes(false);
  out.from = getAddress(`0x${keccak256(pub.slice(1)).slice(-40)}`);
  if (verify) out.pqValid = pqVerify(tx);
  return out;
}

/** Checks the ML-DSA signature(s) of a hybrid tx; publicKey: the enrolled key when the tx does not carry it. */
export function pqVerify(tx, publicKey) {
  const pub = publicKey ? bytes(publicKey) : bytes(tx.pqPublicKey);
  if (pub.length !== PQ_PUBLIC_KEY_SIZE) return false;
  const h = hexToBytes(pqSigningHash(tx));
  const ctx = pqContext(tx.chainId);
  if (!ml_dsa44.verify(pub, h, bytes(tx.pqSignature), ctx)) return false;
  if (bytes(tx.pqNewPublicKey).length) return ml_dsa44.verify(bytes(tx.pqNewPublicKey), h, bytes(tx.pqNewSignature), ctx);
  return true;
}

/** Gas a hybrid tx pays on top of the ordinary intrinsic gas (same formula as core.OysBioPQGas in the node). */
export function pqExtraGas({ pqPublicKey = '0x', pqNewPublicKey = '0x', pqNewSignature = '0x', pqSignature = '0x' }, verifyGas = 8000n) {
  let g = 0n;
  for (const b of [pqPublicKey, pqNewPublicKey, pqNewSignature, pqSignature]) for (const c of bytes(b)) g += c === 0 ? 4n : 16n;
  g += verifyGas;
  if (bytes(pqPublicKey).length || bytes(pqNewPublicKey).length) g += 43n * 20000n;
  if (bytes(pqNewPublicKey).length) g += verifyGas;
  return g;
}
