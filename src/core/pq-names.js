// Wallet names for an account with hybrid signatures (docs/hybrid-pq-accounts.md section 8.11). Such an account cannot give
// the free relay its EIP-712 signature: the network refuses an ECDSA-only signature of an enrolled address (ecrecover is
// locked for it), so the relay path would only fail. The account sends the contract's own functions itself instead, as type
// 0x50 transactions: commit, register (free while it holds no name), renew and release. It pays only the network fee.
// Kept apart from core/names-net.js, which holds the addresses of each network and changes with each names release.

// the direct release of the contract (1.3.0 and later); the other direct functions are in NAMES_WRITE_ABI
export const NAMES_RELEASE_ABI = [
  { type: 'function', name: 'release', stateMutability: 'nonpayable', inputs: [{ name: 'name', type: 'string' }], outputs: [] },
];

export const PQ_NAMES_RELAY_TEXT = 'This address uses hybrid signatures, so the free name relay cannot act for it (it needs an off-chain signature). The account sends the name transaction itself and pays only the network fee. Nothing was signed.';

// the actions an enrolled account sends itself in place of the relay
export const PQ_NAMES_DIRECT = Object.freeze(['commit', 'register', 'renew', 'release']);
