// Hybrid signatures (ECDSA + ML-DSA-44) for an address: the screens, the checks and the decisions of the wallet. The store build
// carries this code, but nothing shows until the network's own fork is active: the wallet shows it only on the OysBio Testnet
// (69798) and the OysBio Mainnet (69797), only when the RPC reports the genesis
// block pinned below, and only when the node answers oys_pqAccount with active: true. The texts are those of section 8.9
// of docs/hybrid-pq-accounts.md in the chain repo, word for word; the transaction itself is core/pqtx.js.
//
// The wallet asks the node with oys_pqAccount (read-only) and decides from that answer alone:
//   hidden   the network has no hybrid accounts (another network, another genesis, the fork is not active, or no answer)
//   hybrid   the address is enrolled: status line, rotation, and every off-chain signature is refused
//   imported the address was imported with a private key: it has no recovery phrase, so it has no ML-DSA-44 key
//   closed   enrolment is closed on this network (the node's kill-switch); enrolled addresses keep working
//   offer    the address may enrol
import { keccak256, formatEther, hashTypedData, encodeFunctionData, parseAbi, getAddress, isAddress, isHex } from 'viem';
import { pqKey, pqKeyFromSeed, bip39Seed, PQ_PUBLIC_KEY_SIZE } from './pqtx.js';

// Where the wallet may offer hybrid signatures: the two OysBio networks, each with the genesis block it knows (a restarted
// network with another genesis is refused until the wallet knows it). Being listed here shows nothing by itself: the node must
// also say that the fork is active (oys_pqAccount active: true, see pqGateOpen).
export const PQ_NETWORKS = Object.freeze({
  mainnet: Object.freeze({ id: 69797, genesis: '0x0c2a77053c33b3b796c15daf41232c6065b76aafc775231058f3d7b80396c441' }),
  testnet: Object.freeze({ id: 69798, genesis: '0x43c1d2bf71ef87c4b8232bb3739f829d53760498ef398d911c386abcc624aa45' }),
});

/** True when the network (key and chain id together) is one where hybrid accounts may be offered. */
export function pqOn(n) {
  if (!n || typeof n !== 'object' || typeof n.key !== 'string') return false;
  const w = Object.prototype.hasOwnProperty.call(PQ_NETWORKS, n.key) ? PQ_NETWORKS[n.key] : null;
  return !!w && Number(n.id) === w.id;
}

/**
 * The runtime gate: true only when the network is listed (pqOn), the genesis the RPC reported is the pinned one, and
 * the node's answer says the fork is active. Anything missing (no answer, another genesis, active false) is false.
 */
export function pqGateOpen(n, genesis, info) {
  if (!pqOn(n)) return false;
  if (typeof genesis !== 'string' || genesis.toLowerCase() !== PQ_NETWORKS[n.key].genesis) return false;
  return !!(info && info.active === true);
}

// the one line on the home card, and its detail
export const PQ_LABEL = 'Protected by two keys';
export const PQ_DETAIL = 'hybrid signatures (ECDSA + ML-DSA-44)';

const big = (v, what) => {
  if (v == null) return null;
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{1,64}$/.test(v)) throw new Error(`oys_pqAccount: ${what} is not a number`);
  return BigInt(v);
};

/**
 * Checks and normalises an answer of oys_pqAccount for address. A node that says "enrolled" must also give the key
 * and its hash, and the hash must be keccak256 of the key: anything else is refused (the wallet then shows nothing).
 */
export function readPQAccount(raw, address) {
  if (!raw || typeof raw !== 'object') throw new Error('oys_pqAccount: no answer');
  if (!isAddress(String(raw.address || '')) || getAddress(raw.address) !== getAddress(address)) throw new Error('oys_pqAccount: the answer is for another address');
  const enrolled = raw.enrolled === true;
  const out = {
    address: getAddress(raw.address),
    active: raw.active === true,
    forkBlock: big(raw.forkBlock, 'forkBlock'),
    enrolOpen: raw.enrolOpen === true,
    enrolCloseBlock: big(raw.enrolCloseBlock, 'enrolCloseBlock'),
    enrolled,
    keyHash: null,
    sinceBlock: big(raw.sinceBlock, 'sinceBlock'),
    publicKey: '0x',
    blockNumber: big(raw.blockNumber, 'blockNumber') ?? 0n,
  };
  if (enrolled) {
    if (!isHex(raw.keyHash) || raw.keyHash.length !== 66) throw new Error('oys_pqAccount: enrolled without a key hash');
    if (!isHex(raw.publicKey) || (raw.publicKey.length - 2) / 2 !== PQ_PUBLIC_KEY_SIZE) throw new Error('oys_pqAccount: enrolled without a 1,312-byte key');
    if (keccak256(raw.publicKey).toLowerCase() !== raw.keyHash.toLowerCase()) throw new Error('oys_pqAccount: the key does not match its hash');
    out.keyHash = raw.keyHash.toLowerCase();
    out.publicKey = raw.publicKey.toLowerCase();
  }
  return out;
}

/** What the wallet shows for an account (see the header). account: { type: 'hd' | 'key' }. */
export function pqView(info, account) {
  if (!info || !info.active) return 'hidden';
  if (info.enrolled) return 'hybrid';
  if (!account || account.type !== 'hd') return 'imported';
  if (!info.enrolOpen) return 'closed';
  return 'offer';
}

// Service keys of OysBio that must never enrol. Each signs with ECDSA only
// (Safe owners and co-signers, attestors checked with ecrecover, bridge validators, relayers, deployers), so enrolment would stop
// that role for good. Addresses come from chain/mainnet/contracts.json and chain/testnet/contracts.json.
// Role keys that are not public (validator signer keys, relay keys of the services) are covered by the warning bullet.
const lower = (list) => Object.freeze(new Set(list.map((a) => a.toLowerCase())));
export const PQ_NEVER_ENROL = Object.freeze({
  mainnet: lower([
    '0x0aeF842C33c05be018E0FD2a491eA4867Be9044d', // co-signer in every genesis Safe
    '0x840d9F4AdaaBe24c2939FfEDDD4579d827D5c74e', // co-signer in every genesis Safe
    '0x436cB8dB0C7561d89B32249a00Eab885469cD83F', '0xcBEB5d084B1Dbc0744a98a0b8f31dB3a1f5F0E23', // owner pair of every genesis Safe since 28 December 2026
    '0x437f39178C2a25420a4B47cAF1607FFA8b612990', '0x4435e0Aa2e912eBd56Af40c74eeF1Ff8b5D688A4', // Safe owner pair A
    '0x1963b193789a7De5E9568f70A1fB6081488EB9cC', '0x4aDFBDE03150A8dddA2F9a5BeFAA80980b7aDFF6', // Safe owner pair B
    '0x9b87Ab42bC34b1e88F28F63EDD7053A910B209F4', '0xd74A9EEf8272E9B2282e951dba34EB5e1118E962', // Safe owner pair C
    '0x7061017F8D1A29a410AD0d77C304B1e693e9F4f0', '0xf967a20B7095EAF6756dda906CFCB561D8ADdEEe', // Safe owner pair D
    '0x827C698576D1f9b95E580d0438FEf52BAF2EaA0d', '0xCf851F338BC23D04A99Ac57436cE1CDD81D748A0', // Safe owner pair E
    '0x389b73704898c55d535e8c897e47b2977c36b967', '0xde0528f4679bc38cdff66a57259dd48259549bb0', '0xf6e2f4c488013517b005607f98e1b93fd0f4b6a6', // private vault attestors
    '0x7C2036F5F24Ed64Aff143D1800F394C087A89aB3', '0x7c8Cc7b6A4620240DE3B3d137D7bfFE57f7d4051', // bridge (ISM) validators
    '0xa0B4FF3f9b4aD40B5bce8E9CEFA7adc9623651A9', // deployer
    '0xC27778155C0F0bfC075ab5Fd3022D8f5CC3c53FF', // bridge deployer
    '0x8676360a25584b0e6a1e4ac765c41e2e8b16f26c', // cross-chain fee recipient
  ]),
  testnet: lower([
    '0x23D53c6997AD9710d84e8214e6CcA4344b80813A', '0x0aEB6457646b5EcA2f7522BF7Cae4E10FF2B5D75', '0x287B1370feF4b92de8C97142352de1F5934D7397', // Safe owners
    '0x8aeae45474eeaf762eba0e8c2b05cd2f7db41fdf', '0xe3576956a049b5b24bc5458a7477e51c662026af', '0xe5b69fbc46078769dd267170e64d175866bf7f73', // private transaction attestors
    '0x73ED77a1AcaA077B774d98C0071313D4B1FCfc45', // private pool postman
    '0x3470dC858726b84A2e22710E1D042BDE3E03514b', // private pool relayer
    '0x306f92ce45fbbfF26EBadea97fCa1634A7972e0e', // mining relayer
    '0xa26498bf3c49e095a3c19df49ea3f31fc8479519', // Intents relayer
    '0xd83ba9ed95649dc69db9c9ce33eedeb9ffc3bf5e', // bridge relayer
    '0xD82D320Fa6d21cB14b4d3923A125dBd7C1EdcDdf', // staking signer
    '0xf21eb7d17540bbd22c095350ffa1f267dbf57f21', '0xeb82a3d130a7c3114dae1bd167cc235875418498', // bridge validators
    '0x185bede83fa8517880761da3a4d1c8422b72ce3b', '0xdb8474b3f9a3a5faf8c7f82ccf52451d72b68f5f', '0x1410256ec15b7f29468889a318f7f5be4660126b', '0xada15f8c44bdccc793b8ffb031981b8ff916b7db', // bridge validators
    '0x764041203Dd122d7236d958F44Aa0A89f5464d31', '0xc2f9389697b4c4ef11bead32af1d26c2293fd5b6', // deployers
  ]),
});

export const NEVER_ENROL_TEXT = 'This address is a service key of OysBio (a Safe owner, a co-signer, an attestor, a bridge validator, a relayer or a deployer). The software that signs with it uses ECDSA only, so the wallet does not turn on hybrid signatures for it.';

/** True when address is a listed service key on network n (a mainnet or testnet entry of PQ_NETWORKS). */
export function neverEnrol(n, address) {
  if (!n || typeof address !== 'string' || !isAddress(address)) return false;
  const list = Object.prototype.hasOwnProperty.call(PQ_NEVER_ENROL, n.key) ? PQ_NEVER_ENROL[n.key] : null;
  return !!list && list.has(address.toLowerCase());
}

/** Why this account cannot enrol, or null. Accounts imported with a private key have no phrase to make the key from. */
export function enrolProblem(account) {
  if (!account || account.type !== 'hd') return IMPORTED_TEXT;
  return null;
}

/** True when a site's signature request must be refused: the address is enrolled on this network. */
export const mustRefuseSignature = (info) => !!(info && info.active && info.enrolled);

// ---- numbers as the screens show them ----
/** Gas rounded to the nearest 5,000, with thousands separators: 948,312 → "950,000". */
export function roundGas(gas) {
  const g = BigInt(gas);
  const r = ((g + 2500n) / 5000n) * 5000n;
  return r.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** Coins with two significant digits: 948,312 gas at 1 gwei → "0.00095". */
export function about(wei) {
  const w = BigInt(wei);
  if (w <= 0n) return '0';
  const digits = w.toString().length;
  const keep = 10n ** BigInt(Math.max(0, digits - 2));
  const r = ((w + keep / 2n) / keep) * keep;
  const s = formatEther(r);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

// what a later transaction pays on top of a plain transfer (one ML-DSA-44 signature, see core.OysBioPQGas)
export const USE_EXTRA_GAS = 46500n;
export const TRANSFER_GAS = 21000n;

// ---- the texts of section 8.9 ----
export const IMPORTED_TEXT = 'This account was imported with a private key. Hybrid signatures need the ML-DSA-44 key that the wallet makes from a recovery phrase, so this account cannot turn them on. Use an account of a recovery phrase.';
export const CLOSED_TEXT = 'Hybrid enrolment is closed on this network. Accounts that already use hybrid signatures keep working, and they can still change their key.';
export const statusLine = (since) => `Hybrid signatures (ECDSA + ML-DSA-44) since block ${BigInt(since)}`;

/** Screen 1. network: { short }, gas: the estimate of the enrolment, price: wei per gas. */
export function enrolText({ network, gas, price }) {
  const p = BigInt(price);
  return {
    title: 'Hybrid signatures for this address',
    intro: 'From now on, every transaction from this address carries two signatures: the usual one (ECDSA) and a post-quantum one (ML-DSA-44). The network refuses any transaction from this address that does not carry both.',
    before: 'Before you turn this on:',
    bullets: [
      ['Only the OysBio Wallet can send from this address afterwards.', 'Other wallets, hardware wallets and scripts that sign only with ECDSA can no longer send from it. They can still receive funds and read the balance.'],
      ['Your recovery phrase holds both keys.', 'The wallet makes the ML-DSA-44 key from the same 12 words. Keep the phrase safe: anyone who has it has both keys, and without it the address cannot be recovered.'],
      ['Off-chain signatures stop working.', 'Permit and other signed approvals (EIP-712) from this address are refused by the wallet, and contracts on this network no longer accept them.'],
      ['Safe owners:', 'if this address owns a Safe, it can no longer sign Safe transactions off chain. Approve them on chain instead, with "Approve hash" (approveHash). The wallet sends that approval as a hybrid transaction.'],
      ['This cannot be turned off.', 'After enrolment the address stays hybrid on this network. You can change the ML-DSA-44 key later (rotation), but you cannot go back to ECDSA only.'],
      ['This network only.', `Enrolment applies on ${network.short} only. Other networks are not affected.`],
      ['Private balances:', 'the Private page inside the wallet keeps opening your private balances after enrolment. Sites get only the key texts and the private pool unlock signed, never a claim or an order. To be safe, take out private pool and private transaction balances before you turn this on.'],
      ['Never enrol a service key.', 'Do not turn this on for an address that is a Safe owner key, a validator key, a relayer key or an attestor key. The software that signs with those keys signs with ECDSA only, so it would stop working.'],
    ],
    fee: `Network fee: about ${about(BigInt(gas) * p)} ${network.symbol} (enrolment uses about ${roundGas(gas)} gas, because the network stores your 1,312-byte post-quantum key). Later transactions from this address use about 46,500 gas more than a plain transfer (about ${about((TRANSFER_GAS + USE_EXTRA_GAS) * p)} ${network.symbol} for a transfer).`,
    checks: ['I have a backup of my recovery phrase.', 'I understand that only the OysBio Wallet can send from this address afterwards.'],
    yes: 'Turn on hybrid signatures',
    no: 'Not now',
  };
}

/** True when the enrolment button may be pressed: both boxes ticked and the balance covers the fee. */
export const enrolReady = ({ checks, balance, maxFee }) => Array.isArray(checks) && checks.length === 2 && checks.every((c) => c === true) && BigInt(balance) >= BigInt(maxFee);

/** The rotation screen. version: the key version the address moves to. */
export function rotateText({ network, version, gas, price }) {
  return {
    title: 'Change the post-quantum key',
    body: `The wallet moves this address to a new ML-DSA-44 key (key version ${BigInt(version)}), made from your recovery phrase. Both the current and the new key sign this change. Use it if you think the current post-quantum key was exposed.`,
    fee: `Network fee: about ${about(BigInt(gas) * BigInt(price))} ${network.symbol} (about ${roundGas(gas)} gas).`,
    yes: 'Change key',
    no: 'Cancel',
  };
}

/** "Signature refused", for an off-chain signature that a site asks from an enrolled address. */
export function refusalText(site) {
  return {
    title: 'Signature refused',
    body: `This address uses hybrid signatures. ${site} asked for an off-chain signature (permit or signed approval). Contracts on this network do not accept ECDSA-only signatures from this address, so this signature could not be used, and signing it could mislead you. Nothing was signed.`,
    hint: 'If the site offers a normal on-chain approval, use that instead.',
    close: 'Close',
  };
}

/** "Approve this Safe transaction on chain". fee: wei of the approveHash transaction. */
export function safeText({ network, fee }) {
  return {
    title: 'Approve this Safe transaction on chain',
    body: `This address uses hybrid signatures, so it cannot sign Safe transactions off chain. Approve the transaction hash on chain instead. The wallet sends approveHash from this address as a hybrid transaction (network fee about ${about(fee)} ${network.symbol}). The other owners then execute the Safe transaction as usual.`,
    yes: 'Approve on chain',
    no: 'Cancel',
  };
}

// ---- Safe ----
export const SAFE_ABI = parseAbi(['function approveHash(bytes32 hashToApprove)']);

/**
 * When a site asks an enrolled address to sign typed data: a Safe transaction (primaryType SafeTx with a verifying
 * contract) becomes the on-chain approval, anything else is refused. typed: the checked typed data (readTyped).
 * Returns { kind: 'safe', safe, safeTxHash, data } or { kind: 'refuse' }.
 */
export function typedDecision(typed) {
  const d = typed && typed.domain;
  if (typed && typed.primaryType === 'SafeTx' && d && isAddress(String(d.verifyingContract || ''))) {
    const { EIP712Domain, ...types } = typed.types || {};
    const safeTxHash = hashTypedData({ domain: d, types, primaryType: 'SafeTx', message: typed.message });
    return { kind: 'safe', safe: getAddress(d.verifyingContract), safeTxHash, data: encodeFunctionData({ abi: SAFE_ABI, functionName: 'approveHash', args: [safeTxHash] }) };
  }
  return { kind: 'refuse' };
}

// ---- keys ----
/**
 * The key version of an enrolled address: the n (1..max) whose ML-DSA-44 key, made from the phrase, has the hash the
 * node holds. 0 when none does (the key was not made by this wallet from this phrase).
 */
export function keyVersionOf({ mnemonic, chainId, genesis, index, keyHash, max = 16, keyOf }) {
  const want = String(keyHash || '').toLowerCase();
  if (!/^0x[0-9a-f]{64}$/.test(want)) return 0;
  const make = keyOf || ((v) => pqKey(mnemonic, chainId, genesis, index, v));
  for (let v = 1; v <= max; v++) {
    if (keccak256(make(v).publicKey).toLowerCase() === want) return v;
  }
  return 0;
}

/**
 * Keys made once per unlock: the BIP-39 seed of a phrase (2,048 rounds of PBKDF2), each ML-DSA-44 key, and the key
 * version found for a key hash. clear() forgets all of it (the wallet calls it when it locks). Entries are keyed by
 * keccak256 of the phrase, never by the phrase itself.
 */
export function pqKeyCache(limit = 64) {
  const seeds = new Map();
  const keys = new Map();
  const versions = new Map();
  const stats = { seeds: 0, keys: 0 };
  const idOf = (mnemonic) => keccak256(new TextEncoder().encode(String(mnemonic)));
  const seedOf = (mnemonic) => {
    const id = idOf(mnemonic);
    if (!seeds.has(id)) { if (seeds.size >= limit) seeds.clear(); seeds.set(id, bip39Seed(mnemonic)); stats.seeds++; }
    return { id, seed: seeds.get(id) };
  };
  const key = (mnemonic, chainId, genesis, index, version) => {
    const { id, seed } = seedOf(mnemonic);
    const k = `${id}|${BigInt(chainId)}|${String(genesis).toLowerCase()}|${BigInt(index)}|${BigInt(version)}`;
    if (!keys.has(k)) { if (keys.size >= limit) keys.clear(); keys.set(k, pqKeyFromSeed(seed, chainId, genesis, index, version)); stats.keys++; }
    return keys.get(k);
  };
  const versionOf = ({ mnemonic, chainId, genesis, index, keyHash, max = 16 }) => {
    const k = `${idOf(mnemonic)}|${BigInt(chainId)}|${String(genesis).toLowerCase()}|${BigInt(index)}|${String(keyHash).toLowerCase()}`;
    if (versions.has(k)) return versions.get(k);
    const v = keyVersionOf({ mnemonic, chainId, genesis, index, keyHash, max, keyOf: (x) => key(mnemonic, chainId, genesis, index, x) });
    if (v) versions.set(k, v);
    return v;
  };
  const clear = () => { seeds.clear(); keys.clear(); versions.clear(); };
  return { key, versionOf, clear, stats, size: () => seeds.size + keys.size + versions.size };
}
