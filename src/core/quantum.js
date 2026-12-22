// OysBio quantum vault in the wallet (testnet only): a vault contract whose only key is a hash-based one-time
// signature (Winternitz, w = 16, over keccak256), made from the user's recovery phrase.
//
// The scheme is the one of contracts/src/OysBioQuantumVault.sol and contracts/scripts/quantum-vault.mjs (the parity
// test in test/quantum.test.mjs checks both). What is new here: the keys come from the recovery phrase, and the vault
// is deployed through CreateX with CREATE2, so the same 12 words give the same vault address and the same keys on any
// computer.
//
//   seed   = BIP-39 seed of the phrase (no passphrase), as for the ordinary accounts
//   master = keccak256(abi.encode(MASTER_TAG, seed, chainId, genesisHash, vaultIndex))
//            one per network AND per genesis block: a key is never shared between two networks, nor between a
//            network and a restart of it from a new genesis (where the same chain id would otherwise bring back keys
//            that already signed on the old chain)
//   salt   = keccak256(abi.encode(SALT_TAG, master))                           public, mixed into every hash
//   key n  = 67 secret elements keccak256(abi.encode(KEY_TAG, master, n, i))
//
// The master is derived from the seed only through hashes; the ordinary accounts come from the seed through BIP-32.
// Someone who breaks the elliptic-curve key of an ordinary account learns that one key, not the seed, so not the vault.
//
// A one-time key must sign ONE message. The background keeps a journal per vault (journal* below) and refuses a
// second, different message for a key index; signing the same message again is harmless and allowed (a resend).
// Before a key signs for the first time, the background also looks for a signature of that key that is already public
// (signedBy below): one sent from another browser or before a reinstall, which this browser's journal cannot know.
import { concat, decodeFunctionData, encodeAbiParameters, encodeDeployData, getAddress, getContractAddress, keccak256, pad, stringToHex, toFunctionSelector, toHex } from 'viem';
import { mnemonicToSeedSync } from '@scure/bip39';
import CODE from './quantum-vault-code.json' with { type: 'json' };

export const CHAINS = 67;
const STEPS = 15;
export const DOMAIN = keccak256(stringToHex('OysBio Quantum Vault v1'));
const KEY_TAG = keccak256(stringToHex('OysBio Quantum Vault key'));
const MASTER_TAG = keccak256(stringToHex('OysBio Quantum Vault master v2'));
const SALT_TAG = keccak256(stringToHex('OysBio Quantum Vault salt v1'));

// CreateX (the same address on every chain that has it; on OysBio Chain since blocks 192877 and 298346, verified).
export const CREATEX = '0xba5Ed099633D3B313e4D5F7bdc1305d3c28ba5Ed';
// The CreateX salt: zero address (anyone may deploy: the code and keys are fixed by the init code, so a deploy by
// someone else makes the same vault), byte 21 = 0x01 (bound to the chain id), then the vault index.
export const createxSalt = (vaultIndex = 0) => `0x${'00'.repeat(20)}01${BigInt(vaultIndex).toString(16).padStart(22, '0')}`;
// CreateX turns that salt into keccak256(chainid ‖ salt) before CREATE2 (CreateX._guard, "ZeroAddress, True").
export const guardedSalt = (chainId, vaultIndex = 0) => keccak256(concat([pad(toHex(BigInt(chainId)), { size: 32 }), createxSalt(vaultIndex)]));

// The networks where the wallet offers the vault, with the hash of their genesis block (block 0): both OysBio networks,
// keyed as in core/networks.js (Mainnet as a trial since 0.10.7, the owner's decision of 22 December 2026). A network
// whose RPC reports another genesis is refused until the wallet knows it; every other chain is refused.
export const QUANTUM_NETWORKS = {
  mainnet: { createx: CREATEX, genesis: '0x0c2a77053c33b3b796c15daf41232c6065b76aafc775231058f3d7b80396c441' },
  testnet: { createx: CREATEX, genesis: '0x43c1d2bf71ef87c4b8232bb3739f829d53760498ef398d911c386abcc624aa45' },
};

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
    outputs: [{ name: 'success', type: 'bool' }],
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
export const EXECUTE_SELECTOR = toFunctionSelector('execute(address,uint256,bytes,uint256,bytes32,bytes32[67])');
export const CREATEX_ABI = [
  { type: 'function', name: 'deployCreate2', stateMutability: 'payable', inputs: [{ name: 'salt', type: 'bytes32' }, { name: 'initCode', type: 'bytes' }], outputs: [{ name: 'newContract', type: 'address' }] },
];

const hex32 = (v) => {
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(v))) throw new Error('expected 32 bytes as 0x + 64 hex digits');
  return v.toLowerCase();
};
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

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

/** The master secret of the vault of a recovery phrase on one network (one genesis). Kept in memory only, never stored. */
export function masterOf(mnemonic, chainId, genesis, vaultIndex = 0) {
  const seed = toHex(mnemonicToSeedSync(String(mnemonic)));
  return keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint256' }],
    [MASTER_TAG, seed, BigInt(chainId), hex32(genesis), BigInt(vaultIndex)],
  ));
}
export const saltOf = (master) => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [SALT_TAG, hex32(master)]));

/** The code that creates the vault: the verified creation code of OysBioQuantumVault (pinned) with its two arguments. */
export const initCodeOf = (salt, firstKeyHash) => encodeDeployData({ abi: [CODE.constructor], bytecode: CODE.bytecode, args: [hex32(salt), hex32(firstKeyHash)] });

/** The vault's address: CREATE2 by CreateX, fixed by the chain id and the init code (so by the phrase). */
export const vaultAddressOf = (chainId, initCode, vaultIndex = 0) =>
  getContractAddress({ opcode: 'CREATE2', from: CREATEX, salt: guardedSalt(chainId, vaultIndex), bytecodeHash: keccak256(initCode) });

/** Everything about the vault of a phrase on one network. `master` is secret: it stays in the background. */
export function vaultOf(mnemonic, chainId, genesis, vaultIndex = 0) {
  const master = masterOf(mnemonic, chainId, genesis, vaultIndex);
  const salt = saltOf(master);
  const initCode = initCodeOf(salt, keyHash(salt, master, 0));
  return { master, salt, initCode, address: vaultAddressOf(chainId, initCode, vaultIndex), vaultIndex };
}

// ---- the journal of one vault ----
// { max, e }: `e` holds the message each recent key index has signed (no secret); `max` is the highest index this
// browser has ever signed with (-1: none). `max` only grows and is never pruned, so a key whose record is gone, or a
// lower nonce reported by an RPC, can never make a used key sign again.

/** A journal from what storage holds; the 0.7.3 layout ({ [index]: entry }) is read too. */
export function journalOf(raw) {
  if (raw && typeof raw === 'object' && raw.e && typeof raw.e === 'object') {
    const idx = Object.keys(raw.e).map(Number).filter(Number.isInteger);
    return { max: Math.max(Number.isInteger(raw.max) ? raw.max : -1, ...idx), e: { ...raw.e } };
  }
  const e = raw && typeof raw === 'object' ? { ...raw } : {};
  const idx = Object.keys(e).map(Number).filter(Number.isInteger);
  return { max: idx.length ? Math.max(...idx) : -1, e };
}

/**
 * The journal rule: key `index` may sign `m` only if it has never signed, or has signed `m` itself (a resend).
 * Returns 'new' or 'same'; throws for a second, different message, and for a key that signed before but whose record
 * is gone.
 */
export function journalCheck(journal, index, m) {
  const j = journalOf(journal);
  const e = j.e[String(index)];
  if (e) {
    if (same(e.m, m)) return 'same';
    throw new Error(`Key #${index} of this vault has already signed another transfer, which has not run yet. Send that one first (Send it now): a one-time key must never sign two different transfers.`);
  }
  if (index <= j.max) throw new Error(`Key #${index} of this vault has signed in this browser before, and that record is gone. It will not sign again. Nothing was signed.`);
  return 'new';
}

/** The journal with key `index` recorded as having signed `entry.m`. */
export function journalAdd(journal, index, entry) {
  const j = journalOf(journal);
  return { max: Math.max(j.max, Number(index)), e: { ...j.e, [String(index)]: entry } };
}

/** Keeps the records of the last few keys below `nonce` (a key the chain has verifiably retired); `max` stays. */
export function journalPrune(journal, nonce, keep = 5) {
  const j = journalOf(journal);
  return { max: j.max, e: Object.fromEntries(Object.entries(j.e).filter(([k]) => Number(k) >= nonce - keep)) };
}

/**
 * Whether the calldata of a transaction is an execute() of `vault` signed by key `index` (whose hash is `keyHash`).
 * Returns the signed call, with its message, or null.
 */
export function signedBy(input, { chainId, vault, salt, index, keyHash: kh }) {
  if (!same(String(input || '').slice(0, 10), EXECUTE_SELECTOR)) return null;
  let d;
  try {
    d = decodeFunctionData({ abi: VAULT_ABI, data: input });
  } catch {
    return null;
  }
  const [to, value, data, minGas, nextKeyHash, sig] = d.args;
  const m = messageHash({ chainId, vault, nonce: index, to, value, data, minGas, nextKeyHash });
  try {
    if (!same(proves(salt, m, [...sig]), kh)) return null;
  } catch {
    return null;
  }
  return { m, to: getAddress(to), value: value.toString(), data, minGas: minGas.toString(), nextKeyHash };
}

export const VAULT_VERSION = CODE.version;
