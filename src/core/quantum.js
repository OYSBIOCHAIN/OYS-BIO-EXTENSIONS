// OysBio quantum vault in the wallet (both OysBio networks; a trial on Mainnet since 0.10.7): a vault contract whose only key is a hash-based one-time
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
import CODE_V2 from './quantum-vault-v2-code.json' with { type: 'json' };

export const CHAINS = 67;
const STEPS = 15;
export const DOMAIN = keccak256(stringToHex('OysBio Quantum Vault v1'));
const KEY_TAG = keccak256(stringToHex('OysBio Quantum Vault key'));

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

// Every way a released wallet has made vaults (QV-2, 0.10.8): the master tag, the creation code and the genesis of each
// network it was used on, and the salt tag, the deployer and the vault index (review QR12). The vault address follows from all of them, so a release that changes any of them must ADD an
// entry at the top and never remove or edit an old one: the wallet scans every entry for deployed vaults, so a vault
// made by an earlier release is still found and still signs. The first entry is the one new vaults are created with.
// (The 0.7.3 test build used other values on the Testnet only; it never reached the store, so it is not listed.)
export const DERIVATIONS = [
  {
    id: 'master-v2/vault-0.1.1',
    masterTag: 'OysBio Quantum Vault master v2',
    saltTag: 'OysBio Quantum Vault salt v1',
    createx: CREATEX, // the CREATE2 deployer; its guarded salt is guardedSalt(chainId, vaultIndex)
    vaultIndex: 0,
    code: { version: CODE.version, bytecode: CODE.bytecode, constructor: CODE.constructor, bytecodeSha256: CODE.bytecodeSha256 },
    genesis: { mainnet: QUANTUM_NETWORKS.mainnet.genesis, testnet: QUANTUM_NETWORKS.testnet.genesis },
  },
];
// OysBioQuantumVault 0.2.0 (OYS-1105, prepared in wallet 0.10.10): execute checks the gas after the call data is copied.
// Same constructor, same execute, same storage; only the creation code differs, so its vaults have other addresses.
// It has its OWN master tag: with the tag of 0.1.1 the one-time keys of a phrase's 0.2.0 vault would be the keys of its
// 0.1.1 vault, and one key would sign two messages (each message names its vault). It is used only on a network where
// a reference vault of 0.2.0 is deployed and verified and pinned here (`deployed`: { address, runtimeCodeKeccak }, as in
// chain/<network>/contracts.json OysBioQuantumVaultV2); the background reads that code before it creates a vault with it.
// Deployed nowhere yet (24 Dec 2026): both are null, so every network keeps creating 0.1.1 vaults. When it is pinned it
// becomes the first entry for that network and is ADDED to DERIVATIONS for good (old vaults stay found).
export const VAULT_V2 = {
  id: 'master-v3/vault-0.2.0',
  masterTag: 'OysBio Quantum Vault master v3',
  saltTag: 'OysBio Quantum Vault salt v1',
  createx: CREATEX,
  vaultIndex: 0,
  code: { version: CODE_V2.version, bytecode: CODE_V2.bytecode, constructor: CODE_V2.constructor, bytecodeSha256: CODE_V2.bytecodeSha256 },
  genesis: { mainnet: QUANTUM_NETWORKS.mainnet.genesis, testnet: QUANTUM_NETWORKS.testnet.genesis },
  deployed: { mainnet: null, testnet: null },
};
const pinnedRef = (r) => !!r && /^0x[0-9a-fA-F]{40}$/.test(String(r.address)) && /^0x[0-9a-fA-F]{64}$/.test(String(r.runtimeCodeKeccak));
/** The reference vault of 0.2.0 on a network ({ address, runtimeCodeKeccak }), or null where it is not deployed. */
export const v2Reference = (netKey, v2 = VAULT_V2) => (pinnedRef(v2.deployed?.[netKey]) ? v2.deployed[netKey] : null);
/** The derivations to scan on one network (key as in core/networks.js) whose genesis is `genesis`, newest first:
 *  0.2.0 first only where its reference vault is pinned. */
export const derivationsFor = (netKey, genesis, v2 = VAULT_V2) =>
  [...(v2Reference(netKey, v2) && !DERIVATIONS.some((d) => d.id === v2.id) ? [v2] : []), ...DERIVATIONS]
    .filter((d) => d.genesis[netKey] && String(d.genesis[netKey]).toLowerCase() === String(genesis || '').toLowerCase());
/** Before a vault of 0.2.0 is created: the code at the pinned reference vault must be the pinned one. Returns a reason, or null. */
export function v2CodeProblem(netKey, code, v2 = VAULT_V2) {
  const ref = v2Reference(netKey, v2);
  if (!ref) return 'The vault version 0.2.0 is not deployed on this network.';
  if (!code || code === '0x' || keccak256(code).toLowerCase() !== String(ref.runtimeCodeKeccak).toLowerCase()) return 'The reference vault of version 0.2.0 on this network does not have the pinned code. Nothing was sent.';
  return null;
}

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
  // the reverts of execute, so a dry run that fails says why (review QR6)
  { type: 'error', name: 'BadSignature', inputs: [] },
  { type: 'error', name: 'ZeroKey', inputs: [] },
  { type: 'error', name: 'NotEnoughGas', inputs: [] },
];
export const EXECUTE_SELECTOR = toFunctionSelector('execute(address,uint256,bytes,uint256,bytes32,bytes32[67])');
export const CREATEX_ABI = [
  { type: 'function', name: 'deployCreate2', stateMutability: 'payable', inputs: [{ name: 'salt', type: 'bytes32' }, { name: 'initCode', type: 'bytes' }], outputs: [{ name: 'newContract', type: 'address' }] },
  // OYS-972 (0.10.16): the block where a vault was created, the start of the lookup window of its key #0
  { type: 'event', name: 'ContractCreation', anonymous: false, inputs: [{ name: 'newContract', type: 'address', indexed: true }, { name: 'salt', type: 'bytes32', indexed: true }] },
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
export function masterOf(mnemonic, chainId, genesis, vaultIndex = 0, derivation = DERIVATIONS[0]) {
  const seed = toHex(mnemonicToSeedSync(String(mnemonic)));
  const tag = keccak256(stringToHex(derivation.masterTag));
  return keccak256(encodeAbiParameters(
    [{ type: 'bytes32' }, { type: 'bytes' }, { type: 'uint256' }, { type: 'bytes32' }, { type: 'uint256' }],
    [tag, seed, BigInt(chainId), hex32(genesis), BigInt(vaultIndex)],
  ));
}
export const saltOf = (master, saltTag = DERIVATIONS[0].saltTag) => keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32' }], [keccak256(stringToHex(saltTag)), hex32(master)]));

/** The code that creates the vault: the verified creation code of OysBioQuantumVault (pinned) with its two arguments. */
export const initCodeOf = (salt, firstKeyHash, code = DERIVATIONS[0].code) => encodeDeployData({ abi: [code.constructor], bytecode: code.bytecode, args: [hex32(salt), hex32(firstKeyHash)] });

/** The vault's address: CREATE2 by CreateX, fixed by the chain id and the init code (so by the phrase). */
export const vaultAddressOf = (chainId, initCode, vaultIndex = 0, createx = CREATEX) =>
  getContractAddress({ opcode: 'CREATE2', from: createx, salt: guardedSalt(chainId, vaultIndex), bytecodeHash: keccak256(initCode) });

/** Everything about the vault of a phrase on one network. `master` is secret: it stays in the background. */
export function vaultOf(mnemonic, chainId, genesis, vaultIndex = 0, derivation = DERIVATIONS[0]) {
  const master = masterOf(mnemonic, chainId, genesis, vaultIndex, derivation);
  const salt = saltOf(master, derivation.saltTag);
  const initCode = initCodeOf(salt, keyHash(salt, master, 0), derivation.code);
  return { master, salt, initCode, address: vaultAddressOf(chainId, initCode, vaultIndex, derivation.createx), vaultIndex, derivation: derivation.id };
}

// ---- before a real signature: a dry run with a throw-away key (QV-1, 0.10.8) ----
// A real one-time signature must never leave the browser except in the transaction that is broadcast: an eth_call or
// eth_estimateGas that carries it hands it to the RPC operator without putting it on chain, where no later lookup can
// find it. The dry run signs the same call with a random key that exists only here, and the eth_call replaces the
// vault's keyHash (storage slot 0; `salt` is immutable, `nonce` is slot 1) by that key's hash through a state override.
// Every check of execute runs (signature, key switch, gas, the call itself); nothing of the vault's own keys is in it.
export const KEYHASH_SLOT = pad('0x0', { size: 32 });
export function dryRun({ chainId, vault, salt, nonce, to, value = 0n, data = '0x', minGas }, random32) {
  const throwaway = hex32(random32);
  const kh = keyHash(salt, throwaway, 0);
  const next = keyHash(salt, throwaway, 1);
  const m = messageHash({ chainId, vault, nonce, to, value, data, minGas, nextKeyHash: next });
  const sig = sign(salt, throwaway, 0, m);
  return {
    args: [to, BigInt(value), data, BigInt(minGas), next, sig],
    stateOverride: [{ address: vault, stateDiff: [{ slot: KEYHASH_SLOT, value: kh }] }],
  };
}

/**
 * What a failed dry run means (review QR6). An RPC without state overrides (or any other trouble that is not a revert)
 * leaves the check of the call from the vault (quantumCall) as the only one: { ran: false, why: 'unsupported' }. BadSignature
 * means the RPC ignored the override (the throw-away key is not the vault's): { ran: false, why: 'ignored' }. Every other
 * revert would also revert the real transfer and use up the key: { refuse: message }.
 */
// contract audit SC3 (Info): the vault checks its gas before the cost of copying the calldata, so a very large call could
// pass the check and still run short. The wallet signs no execute whose calldata is above 32 KB.
export const MAX_CALL_DATA = 32 * 1024;
export function callDataCheck(data = '0x') {
  const hex = String(data || '0x');
  if (!/^0x([0-9a-fA-F]{2})*$/.test(hex)) throw new Error('The call data is not valid. Nothing was signed.');
  if ((hex.length - 2) / 2 > MAX_CALL_DATA) throw new Error('The call data is larger than 32 KB. The vault does not sign it. Nothing was signed.');
}
export function dryRunVerdict(e) {
  const reverted = e && typeof e.walk === 'function' ? e.walk((x) => x && x.name === 'ContractFunctionRevertedError') : null;
  if (!reverted) return { ran: false, why: 'unsupported' };
  const name = reverted.data && reverted.data.errorName;
  if (name === 'BadSignature') return { ran: false, why: 'ignored' };
  if (name === 'NotEnoughGas') return { refuse: 'The vault would not have enough gas for this transfer. Nothing was signed.' };
  if (name === 'ZeroKey') return { refuse: 'The vault refuses an empty next key. Nothing was signed.' };
  return { refuse: 'The transfer would fail inside the vault. Nothing was signed.' };
}

// ---- a token that answers false (QV-10, 0.10.8) ----
/** For an ERC-20 transfer(…) call: true when the eth_call answered a 32-byte false (the token refused without a revert). */
export function tokenSaidNo(callData, returned) {
  if (String(callData || '').slice(0, 10).toLowerCase() !== '0xa9059cbb') return false;
  const r = String(returned || '0x');
  if (!/^0x[0-9a-fA-F]*$/.test(r) || r.length < 66) return false; // no answer (older tokens): the revert check decides
  return BigInt(r.slice(0, 66)) === 0n;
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

// ---- the lookup of a key's public signature (QV-1, 0.10.8; review QR3, QR4, QR5, QR11; OYS-972, 0.10.16) ----
// What the vault records on chain: `nonce`, `keyHash` and an Executed event per key that ran. A signature that was
// broadcast but reverted (out of gas, a send that failed) or is still pending is NOT on chain state, so the lookup reads
// the vault's execute() calls: the pending block, the explorer's list of the vault's execute() calls
// (/api/vault-calls: deposits and other transactions are not in it, so nobody can bury a signature under cheap
// transfers), and the blocks the explorer has not indexed yet. An explorer without that list is read through the
// address list instead (every page). The Executed events (on-chain truth) only narrow the window: key #n becomes
// current in the block where key #n-1 ran, and no wallet signs with it before; the window starts LOOKUP_MARGIN blocks
// before that block. OYS-972 (0.10.16): when the explorer cannot be used (unreachable, behind, a broken list, a window
// too big for it, or a network without one), the same window is read from the network itself (lookupByNetwork). If
// that cannot be read either, the lookup throws and nothing is signed (the recovery path is in docs/quantum-vault.md,
// "When the check refuses").
export const LOOKUP_MAX_CALLS = 10000; // execute() calls in the window whose input is read (each one paid for)
export const LOOKUP_MAX_PAGES = 400; // explorers without /api/vault-calls: pages of the address list (its own limit)
export const LOOKUP_MAX_LAG = 64; // blocks the explorer may be behind; they are read from the RPC
export const LOOKUP_MARGIN = 64; // blocks before the event that made the key current (a reorganised block)
// OYS-972: the check through the network only
export const LOOKUP_LOGS_STEP = 5000; // blocks per log search (the public RPC answers at most 5,000 blocks a request)
export const LOOKUP_LOGS_COST = 10; // a log search counts as 10 requests (as the public RPC counts it)
export const LOOKUP_RPC_BATCH = 20; // blocks read together, in one batch request
export const LOOKUP_RPC_RATE = 40; // requests a second at most (the public RPC allows 50): it never has to slow the wallet down
export const LOOKUP_RPC_BUDGET_MS = 150000; // one check reads at most this long (a browser stops longer work); the next goes on
export const LOOKUP_CONTINUE = 'Checking through the network:'; // the start of the message of a check that is not finished
/** The lookup's own error: shown as it is, "Nothing was signed" included. */
export class LookupRefused extends Error {}

/**
 * What an earlier check of this vault has read, as stored by io.saveMark: { index, keyHash, from, to } (blocks from..to
 * hold no signature of key #index) or { index, keyHash, down } (the logs from block `down` to the head hold no event
 * that made key #index current: the search for it goes on below). Another key, or anything else, gives null.
 */
export function lookupMark(m, { index, keyHash: kh }) {
  if (!m || typeof m !== 'object' || m.index !== index || !/^0x[0-9a-fA-F]{64}$/.test(String(m.keyHash)) || !same(m.keyHash, kh)) return null;
  const block = (x) => Number.isSafeInteger(x) && x >= 0;
  if (m.from !== undefined) return block(m.from) && Number.isSafeInteger(m.to) && m.to >= m.from - 1 ? { index, keyHash: kh, from: m.from, to: m.to } : null;
  return block(m.down) ? { index, keyHash: kh, down: m.down } : null;
}
// io.saveMark(null) forgets the mark; a mark that cannot be saved only makes a later check read more
async function keepMark(io, m) {
  if (typeof io.saveMark !== 'function') return;
  try {
    await io.saveMark(m);
  } catch { /* a shortcut only */ }
}
const byNetworkReady = (io) => typeof io.block === 'function' && typeof io.executedIn === 'function' && typeof io.createdIn === 'function';

/**
 * Finds a public signature of key `index` of the vault. `io` reads the network (all async):
 *   pending()        → [{ hash, to, input }] of the pending block (may throw: optional)
 *   executed()       → [{ nonce, blockNumber }] of the vault's Executed events (may throw: then the window is all history)
 *   head()           → the latest block number
 *   calls(from, before) → the explorer's JSON of /api/vault-calls/<vault>?from=&before= (an error with status 404:
 *                      an older explorer; optional)
 *   page(p)          → the explorer's JSON of /api/address/<vault>?tab=txs&page=p (throw when unreachable); a network
 *                      without an explorer has neither calls nor page
 *   tx(hash)         → { to, input } or null
 *   block(number)    → [{ hash, to, input }] of a mined block (throw when it cannot be read)
 * and for the check through the network only (OYS-972; without these an explorer that cannot be used refuses):
 *   executedIn(from, to) → [{ nonce, blockNumber }] of the vault's Executed events in blocks from..to
 *   createdIn(from, to)  → [{ blockNumber }] of the vault's creation in blocks from..to (CreateX ContractCreation)
 *   mark(), saveMark(m)  → what an earlier check read (lookupMark; null forgets it). Optional.
 *   now(), sleep(ms)     → the clock and a pause (Date.now and setTimeout when left out)
 * Returns { ...signedBy, hash } or null; throws LookupRefused when it cannot be sure.
 */
export async function findPublished(io, { chainId, vault, salt, index, keyHash: kh }) {
  const look = { chainId, vault, salt, index, keyHash: kh };
  const fail = (why) => new LookupRefused(`${why} Key #${index} was not checked against transfers signed elsewhere, so nothing was signed. Try again in a moment.`);
  const inputs = [];
  const seen = new Set();
  const add = (hash, input) => {
    const h = String(hash || '').toLowerCase();
    if (h && seen.has(h)) return;
    if (h) seen.add(h);
    inputs.push({ hash, input });
  };
  try {
    for (const t of (await io.pending()) || []) if (t && same(t.to, vault)) add(t.hash, t.input);
  } catch { /* an RPC without a pending block: the explorer below still answers */ }
  const head = Number(await io.head());
  if (!Number.isSafeInteger(head) || head < 0) throw fail('The network did not say which block is the latest.');
  // the window: from the block where key #index became current (the Executed event of key #index-1), on chain
  let from = 0;
  let known = false;
  let ev = null;
  try {
    ev = (await io.executed()) || [];
  } catch { /* no logs: the whole history is read */ }
  if (ev) {
    // an event from a block the network does not have yet would move the window past the explorer's rows (QR11)
    if (ev.some((e) => !(Number(e.blockNumber) >= 0 && Number(e.blockNumber) <= head))) throw fail('The network reported vault events from blocks it does not have.');
    const nonces = new Set(ev.map((e) => Number(e.nonce)));
    const consistent = ev.length === index && [...Array(index).keys()].every((k) => nonces.has(k));
    if (consistent && index >= 1) {
      from = Math.max(0, Number(ev.find((e) => Number(e.nonce) === index - 1).blockNumber) - LOOKUP_MARGIN);
      known = true;
    }
  }
  const check = (list) => {
    for (const x of list) {
      const f = signedBy(x.input, look);
      if (f) return { ...f, hash: x.hash };
    }
    return null;
  };
  const viaExplorer = async () => {
    if (typeof io.calls !== 'function' && typeof io.page !== 'function') throw fail('This network has no explorer to list the vault\'s calls.');
    const listed = [];
    let indexed;
    let first;
    if (typeof io.calls === 'function') {
      try {
        first = await io.calls(from, null);
      } catch (e) {
        if (!(e && e.status === 404)) throw fail('The explorer could not be reached.');
      }
    }
    if (first !== undefined) {
      // only the vault's execute() calls, newest first, page by page along the explorer's cursor
      let j = first;
      const cursors = new Set();
      for (;;) {
        if (!j || !Array.isArray(j.calls)) throw fail('The explorer answered without a list of vault calls.');
        if (j === first) indexed = j.indexed;
        for (const t of j.calls) if (t && t.hash) listed.push(t.hash);
        if (listed.length > LOOKUP_MAX_CALLS) throw fail(`The vault has more than ${LOOKUP_MAX_CALLS} vault calls to check since its key last changed.`);
        if (j.next == null) break;
        if (typeof j.next !== 'string' || cursors.has(j.next)) throw fail('The explorer gave a broken list of vault calls.');
        cursors.add(j.next);
        try {
          j = await io.calls(from, j.next);
        } catch {
          throw fail('The explorer could not be reached.');
        }
      }
    } else {
      if (typeof io.page !== 'function') throw fail('The explorer could not be reached.');
      // an explorer without /api/vault-calls: every page of the address list down to the window
      let done = false;
      let size = 0;
      for (let p = 1; p <= LOOKUP_MAX_PAGES && !done; p++) {
        let j;
        try {
          j = await io.page(p);
        } catch {
          throw fail('The explorer could not be reached.');
        }
        if (!j || !Array.isArray(j.txs)) throw fail('The explorer answered without a list of transactions.');
        if (p === 1) indexed = j.indexed;
        // the end of the list is a short page, so the size of a page must be known (QR4)
        size = j.pageSize;
        if (!Number.isInteger(size) || size <= 0) throw fail('The explorer did not say how many transactions a page holds.');
        for (const t of j.txs) {
          if (!t) continue;
          if (Number.isFinite(Number(t.block)) && Number(t.block) < from) { done = true; break; }
          if (same(t.method, EXECUTE_SELECTOR)) listed.push(t.hash);
        }
        if (j.txs.length < size) done = true;
      }
      if (!done) throw fail(`The vault has more than ${LOOKUP_MAX_PAGES * size} transactions to check since its key last changed.`);
    }
    // how far the explorer has indexed: without it, blocks it has not read yet would be skipped (QR3; -1 after a reset)
    if (!Number.isInteger(indexed) || indexed < 0) throw fail('The explorer did not say how far it has read the chain.');
    // blocks the explorer has not indexed yet: read from the RPC (an explorer ahead of this RPC is fine)
    if (head > indexed) {
      if (head - indexed > LOOKUP_MAX_LAG) throw fail(`The explorer is ${head - indexed} blocks behind the network.`);
      for (let b = Math.max(indexed + 1, from); b <= head; b++) {
        let txs;
        try {
          txs = await io.block(b);
        } catch {
          throw fail(`Block ${b} could not be read.`);
        }
        for (const t of txs || []) if (t && same(t.to, vault)) add(t.hash, t.input);
      }
    }
    const early = check(inputs);
    if (early) return early;
    // the listed calls, newest first, read in batches; the first signature of the key ends the search
    const todo = [...new Set(listed.map((h) => String(h).toLowerCase()))].filter((h) => !seen.has(h));
    for (let i = 0; i < todo.length; i += 20) {
      const got = await Promise.all(todo.slice(i, i + 20).map((h) => io.tx(h).catch(() => undefined)));
      const batch = [];
      got.forEach((tx, k) => {
        if (!tx) throw fail(`Transaction ${todo[i + k].slice(0, 10)}… could not be read.`);
        if (same(tx.to, vault)) batch.push({ hash: todo[i + k], input: tx.input });
      });
      const f = check(batch);
      if (f) return f;
    }
    return null;
  };
  let found;
  try {
    found = await viaExplorer();
  } catch (e) {
    // OYS-972: what the explorer could not answer is read from the network itself
    if (!(e instanceof LookupRefused) || !byNetworkReady(io)) throw e;
    return lookupByNetwork(io, look, { head, from: known ? from : null, inputs, check, why: e.message });
  }
  // the blocks checked, for a later check of the same key through the network (the newest LOOKUP_MARGIN are read again)
  if (found === null) await keepMark(io, { index, keyHash: kh, from, to: Math.max(from - 1, head - LOOKUP_MARGIN) });
  return found;
}

// OYS-972 (0.10.16): the check through the network only. The window (from LOOKUP_MARGIN blocks before the block where
// key #index became current, to the head) is read block by block from the RPC: a block holds every transaction sent to
// the vault, reverted ones too, and the pending block was read above. Without the window's start from the events, it is
// searched in the logs, newest first, LOOKUP_LOGS_STEP blocks at a time: the Executed event of key #index-1, or the
// vault's creation for key #0. Reading is paced (LOOKUP_RPC_RATE) and stops after LOOKUP_RPC_BUDGET_MS with what it has
// read saved (io.saveMark): the next check goes on from there, and a later check of the same key starts after the
// blocks already read, less LOOKUP_MARGIN. A block or log that cannot be read stops it: nothing is signed.
async function lookupByNetwork(io, look, { head, from, inputs, check, why }) {
  const { vault, index, keyHash: kh } = look;
  const reason = String(why || '').split(/(?<=\.)\s/)[0];
  const stop = (what) => new LookupRefused(`${what} ${reason} Key #${index} was not checked against transfers signed elsewhere, so nothing was signed. Try again in a moment.`);
  const more = (what) => new LookupRefused(`${LOOKUP_CONTINUE} ${reason} ${what} Nothing was signed yet. Review again to continue.`);
  const now = typeof io.now === 'function' ? () => Number(io.now()) : () => Date.now();
  const sleep = typeof io.sleep === 'function' ? (ms) => io.sleep(ms) : (ms) => new Promise((r) => setTimeout(r, ms));
  const t0 = now();
  let spent = 0;
  // before each request: wait until the requests made so far fit LOOKUP_RPC_RATE a second
  const pace = async (cost) => {
    const wait = t0 + (spent / LOOKUP_RPC_RATE) * 1000 - now();
    spent += cost;
    if (wait > 0) await sleep(wait);
  };
  const late = () => now() - t0 >= LOOKUP_RPC_BUDGET_MS;
  const early = check(inputs);
  if (early) return early;
  let mark = null;
  if (typeof io.mark === 'function') {
    try {
      mark = lookupMark(await io.mark(), look);
    } catch { /* read everything again */ }
  }
  let start = from;
  if (mark && mark.from !== undefined && start !== null && mark.from > start) mark = null; // another window: read again
  if (mark && mark.down !== undefined && start !== null) mark = null;
  if (start === null && mark && mark.from !== undefined) start = mark.from;
  if (start === null) {
    let hi = mark && mark.down !== undefined ? Math.min(mark.down - 1, head) : head;
    let at = null;
    while (at === null) {
      if (hi < 0) {
        await keepMark(io, null);
        throw stop(index >= 1 ? `The network has no Executed event of key #${index - 1}, so it is not known since when key #${index} is current.` : 'The network does not show when the vault was created.');
      }
      if (late()) {
        await keepMark(io, { index, keyHash: kh, down: hi + 1 });
        throw more(`Looking for the block where key #${index} became current: blocks ${hi + 1} to ${head} are searched.`);
      }
      const lo = Math.max(0, hi - LOOKUP_LOGS_STEP + 1);
      await pace(LOOKUP_LOGS_COST);
      let got;
      try {
        got = index >= 1 ? await io.executedIn(lo, hi) : await io.createdIn(lo, hi);
      } catch {
        got = null;
      }
      if (!Array.isArray(got)) {
        await keepMark(io, { index, keyHash: kh, down: hi + 1 });
        throw stop(`The vault's events in blocks ${lo} to ${hi} could not be read.`);
      }
      for (const e of got) {
        const b = Number(e && e.blockNumber);
        if (!(Number.isSafeInteger(b) && b >= lo && b <= hi)) throw stop('The network gave vault events from other blocks than it was asked for.');
        if (index >= 1) {
          const k = Number(e.nonce);
          // an event of the current key or a later one: the vault moved on meanwhile (or the RPC is wrong)
          if (!(Number.isSafeInteger(k) && k >= 0 && k < index)) throw stop(`The network reported an event of key #${String(e.nonce)} while the vault is at key #${index}.`);
          if (k === index - 1) at = at === null ? b : Math.min(at, b);
        } else at = at === null ? b : Math.min(at, b);
      }
      hi = lo - 1;
    }
    start = Math.max(0, at - LOOKUP_MARGIN);
    mark = null;
    await keepMark(io, { index, keyHash: kh, from: start, to: start - 1 });
  }
  let next = start;
  if (mark && mark.from !== undefined) {
    if (mark.to > head) throw stop(`The network says its latest block is ${head}, but this wallet has read up to block ${mark.to} before: the RPC is behind.`);
    next = Math.max(next, mark.to + 1);
  }
  let clean = next - 1; // every block from `start` to here holds no signature of the key
  const save = () => keepMark(io, { index, keyHash: kh, from: start, to: Math.max(start - 1, Math.min(clean, head - LOOKUP_MARGIN)) });
  const read = (nums) => Promise.all(nums.map((b) => io.block(b)));
  while (next <= head) {
    if (late()) {
      await save();
      const total = head - start + 1;
      throw more(`Blocks ${start} to ${next - 1} of ${start} to ${head} are checked (${Math.floor(((next - start) * 100) / total)}%).`);
    }
    const last = Math.min(head, next + LOOKUP_RPC_BATCH - 1);
    const nums = Array.from({ length: last - next + 1 }, (_, k) => next + k);
    await pace(nums.length);
    let got = null;
    try {
      got = await read(nums);
    } catch {
      // a busy RPC: once more after a pause
      await sleep(2000);
      try {
        got = await read(nums);
      } catch { /* refused below */ }
    }
    if (!got || got.some((txs) => !Array.isArray(txs))) {
      await save();
      throw stop(`Blocks ${next} to ${last} could not be read.`);
    }
    const batch = [];
    for (const txs of got) for (const t of txs) if (t && same(t.to, vault)) batch.push({ hash: t.hash, input: t.input });
    const f = check(batch);
    if (f) return f;
    clean = last;
    next = last + 1;
  }
  await save();
  return null;
}

export const VAULT_VERSION = CODE.version;
