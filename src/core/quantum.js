// OysBio quantum vault in the wallet (0.7.3, testnet only): a vault contract whose only key is a hash-based one-time
// signature (Winternitz, w = 16, over keccak256), made from the user's recovery phrase.
//
// The scheme is the one of contracts/src/OysBioQuantumVault.sol and contracts/scripts/quantum-vault.mjs (the parity
// test in test/quantum.test.mjs checks both). What is new here: the keys come from the recovery phrase, and the vault
// is deployed through CreateX with CREATE2, so the same 12 words give the same vault address and the same keys on any
// computer.
//
//   seed   = BIP-39 seed of the phrase (no passphrase), as for the ordinary accounts
//   master = keccak256(abi.encode(MASTER_TAG, seed, chainId, vaultIndex))     one per network: a key is never shared
//                                                                              between the vaults of two networks
//   salt   = keccak256(abi.encode(SALT_TAG, master))                           public, mixed into every hash
//   key n  = 67 secret elements keccak256(abi.encode(KEY_TAG, master, n, i))
//
// The master is derived from the seed only through hashes; the ordinary accounts come from the seed through BIP-32.
// Someone who breaks the elliptic-curve key of an ordinary account learns that one key, not the seed, so not the vault.
//
// A one-time key must sign ONE message. The background keeps a journal per vault and refuses a second, different
// message for a key index (journalCheck below); signing the same message again is harmless and allowed (a resend).
import { concat, encodeAbiParameters, encodeDeployData, getContractAddress, keccak256, pad, stringToHex, toHex } from 'viem';
import { mnemonicToSeedSync } from '@scure/bip39';
import CODE from './quantum-vault-code.json' with { type: 'json' };

export const CHAINS = 67;
const STEPS = 15;
export const DOMAIN = keccak256(stringToHex('OysBio Quantum Vault v1'));
const KEY_TAG = keccak256(stringToHex('OysBio Quantum Vault key'));
const MASTER_TAG = keccak256(stringToHex('OysBio Quantum Vault master v1'));
const SALT_TAG = keccak256(stringToHex('OysBio Quantum Vault salt v1'));

// CreateX (the same address on every chain that has it; on OysBio Chain since blocks 192877 and 298346, verified).
export const CREATEX = '0xba5Ed099633D3B313e4D5F7bdc1305d3c28ba5Ed';
// The CreateX salt: zero address (anyone may deploy: the code and keys are fixed by the init code, so a deploy by
// someone else makes the same vault), byte 21 = 0x01 (bound to the chain id), then the vault index.
export const createxSalt = (vaultIndex = 0) => `0x${'00'.repeat(20)}01${BigInt(vaultIndex).toString(16).padStart(22, '0')}`;
// CreateX turns that salt into keccak256(chainid ‖ salt) before CREATE2 (CreateX._guard, "ZeroAddress, True").
export const guardedSalt = (chainId, vaultIndex = 0) => keccak256(concat([pad(toHex(BigInt(chainId)), { size: 32 }), createxSalt(vaultIndex)]));

// The networks where the wallet offers the vault. The vault is not audited yet: testnet only.
export const QUANTUM_NETWORKS = { testnet: { createx: CREATEX } };

export const VAULT_ABI = [
  { type: 'function', name: 'keyHash', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  { type: 'function', name: 'nonce', stateMutability: 'view', inputs: [], outputs: [{ type: 'uint256' }] },
  { type: 'function', name: 'salt', stateMutability: 'view', inputs: [], outputs: [{ type: 'bytes32' }] },
  {
    type: 'function', name: 'execute', stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' }, { name: 'data', type: 'bytes' },
      { name: 'minGas', type: 'uint256' }, { name: 'nextKeyHash', type: 'bytes32' }, { name: 'sig', type: 'bytes32[67]' },
    ],
    outputs: [{ name: 'success', type: 'bool' }, { name: 'result', type: 'bytes' }],
  },
  {
    type: 'event', name: 'Executed', anonymous: false,
    inputs: [
      { name: 'nonce', type: 'uint256', indexed: true }, { name: 'to', type: 'address', indexed: true },
      { name: 'value', type: 'uint256', indexed: false }, { name: 'success', type: 'bool', indexed: false },
      { name: 'nextKeyHash', type: 'bytes32', indexed: false },
    ],
  },
];
export const CREATEX_ABI = [
  { type: 'function', name: 'deployCreate2', stateMutability: 'payable', inputs: [{ name: 'salt', type: 'bytes32' }, { name: 'initCode', type: 'bytes' }], outputs: [{ name: 'newContract', type: 'address' }] },
];

const hex32 = (v) => {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(v))) throw new Error('expected 32 bytes as 0x + 64 hex digits');
  return v.toLowerCase();
};

/** One chain step: keccak256(abi.encode(salt, i << 8 | j, x)). */
export function step(salt, i, j, x) {
  return keccak256(concat([salt, pad(toHex((i << 8) | j), { size: 32 }), x]));
}

/** The 64 base-16 digits of a message, most significant first, then the three checksum digits. */
export function digits(m) {
  const d = [...hex32(m).slice(2)].map((c) => parseInt(c, 16));
  const checksum = d.reduce((a, v) => a + (STEPS - v), 0);
  d.push((checksum >> 8) & 0xf, (checksum >> 4) & 0xf, checksum & 0xf);
  return d;
}

/** The 67 secret elements of key `index`. */
export function secretKey(master, index) {
  hex32(master);
  return Array.from({ length: CHAINS }, (_, i) =>
    keccak256(encodeAbiParameters(
      [{ type: 'bytes32' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'uint256' }],
      [KEY_TAG, master, BigInt(index), BigInt(i)],
    )));
}

const run = (salt, i, from, to, x) => {
  for (let j = from; j < to; j++) x = step(salt, i, j, x);
  return x;
};

/** Hash of the public key of `index`: what the vault stores. */
export function keyHash(salt, master, index) {
  hex32(salt);
  const pk = secretKey(master, index).map((sk, i) => run(salt, i, 0, STEPS, sk));
  return keccak256(concat([salt, ...pk]));
}

/** Signs message `m` with key `index`. Use only after journalCheck has accepted (index, m). */
export function sign(salt, master, index, m) {
  hex32(salt);
  const d = digits(m);
  return secretKey(master, index).map((sk, i) => run(salt, i, 0, d[i], sk));
}

/** The key hash a signature proves for `m` (the vault's publicKeyHash). */
export function proves(salt, m, sig) {
  if (!Array.isArray(sig) || sig.length !== CHAINS) throw new Error(`a signature has ${CHAINS} elements`);
  const d = digits(m);
  const pk = sig.map((x, i) => run(salt, i, d[i], STEPS, hex32(x)));
  return keccak256(concat([hex32(salt), ...pk]));
}

/** The message the vault checks (OysBioQuantumVault.messageHash). */
export function messageHash({ chainId, vault, nonce, to, value = 0n, data = '0x', minGas = 0n, nextKeyHash }) {
  return keccak256(encodeAbiParameters(
    [
      { type: 'bytes32' }, { type: 'uint256' }, { type: 'address' }, { type: 'uint256' }, { type: 'address' },
      { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint256' }, { type: 'bytes32' },
    ],
    [DOMAIN, BigInt(chainId), vault, BigInt(nonce), to, BigInt(value), keccak256(data), BigInt(minGas), hex32(nextKeyHash)],
  ));
}

/** The master secret of the vault of a recovery phrase on one network. Kept in memory only, never stored. */
export function masterOf(mnemonic, chainId, vaultIndex = 0) {
  const seed = toHex(mnemonicToSeedSync(String(mnemonic)));
  return keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes' }, { type: 'uint256' }, { type: 'uint256' }],
    [MASTER_TAG, seed, BigInt(chainId), BigInt(vaultIndex)],
  ));
}
export const saltOf = (master) => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [SALT_TAG, hex32(master)]));

/** The code that creates the vault: the verified creation code of OysBioQuantumVault 0.1.0 with its two arguments. */
export const initCodeOf = (salt, firstKeyHash) => encodeDeployData({ abi: [CODE.constructor], bytecode: CODE.bytecode, args: [hex32(salt), hex32(firstKeyHash)] });

/** The vault's address: CREATE2 by CreateX, fixed by the chain id and the init code (so by the phrase). */
export const vaultAddressOf = (chainId, initCode, vaultIndex = 0) =>
  getContractAddress({ opcode: 'CREATE2', from: CREATEX, salt: guardedSalt(chainId, vaultIndex), bytecodeHash: keccak256(initCode) });

/** Everything about the vault of a phrase on one network. `master` is secret: it stays in the background. */
export function vaultOf(mnemonic, chainId, vaultIndex = 0) {
  const master = masterOf(mnemonic, chainId, vaultIndex);
  const salt = saltOf(master);
  const initCode = initCodeOf(salt, keyHash(salt, master, 0));
  return { master, salt, initCode, address: vaultAddressOf(chainId, initCode, vaultIndex), vaultIndex };
}

/**
 * The journal rule: key `index` may sign `m` only if it has signed nothing yet, or `m` itself (a resend).
 * Returns 'new' or 'same'; throws for a second, different message.
 */
export function journalCheck(journal, index, m) {
  const e = journal && journal[String(index)];
  if (!e) return 'new';
  if (String(e.m).toLowerCase() === String(m).toLowerCase()) return 'same';
  throw new Error(`Key #${index} of this vault has already signed another transfer, which has not run yet. Send that one first (Send it now): a one-time key must never sign two different transfers.`);
}

export const VAULT_VERSION = CODE.version;
