// OysBio Names in the wallet (0.10.15; contract 1.6.0 on Mainnet and Testnet): where the registry is on each network,
// and the small pure pieces the popup and the background share. A name is an NFT (ERC-721): the first name of an account is
// free and gasless, lasts a period and renews free for the account that registered it (one free renewal per account per
// period; contract 1.6.0: a free name received from another account does not renew, its holder keeps it by paying the fee
// once with makePermanent, or it runs out); each
// further name is bought once for the contract's fee (1,000 OYS) from the account itself and never expires (no yearly fee,
// never renewed); every name can be transferred. A name is optional: with no contract on a network the wallet shows nothing
// of it, and a wallet without a name works exactly as before.
import { keccak256, stringToHex } from 'viem';
import { parseNameInput, shortAddress, isValidName, nameTokenId, NAME_PERMANENT, isPermanentExpiry } from './names.js';

// info: GET /api/names of the explorer (the wallet reads only the relay's rule for a reservation from it, commitWork);
// commitBits: the reservation work the wallet does when that answer cannot be read. Security review 23 Dec 2026 (SR-01,
// SR-13): the Mainnet relay takes a reservation only when the account signed it and with its proof of work; the Testnet
// relay asks for no work.
export const NAMES = {
  // Names 1.6.0 (24 Dec 2026, source-verified): Testnet from block 897,645 (1.4.0 retired), Mainnet from block 791,704 (the
  // names of the retired 1.5.0 copied with their holders). Update only these two addresses when the registry moves again.
  testnet: { contract: '0x6983f4c0054bb241ff9fa9460a9633c3bbad5bfd', relay: 'https://explorer-testnet.oys.bio/api/names/relay', commit: 'https://explorer-testnet.oys.bio/api/names/commit', info: 'https://explorer-testnet.oys.bio/api/names', difficulty: 18, commitBits: 0 },
  mainnet: { contract: '0xa459cb73a9b8d8d8201b989647585eea740c9245', relay: 'https://explorer.oys.bio/api/names/relay', commit: 'https://explorer.oys.bio/api/names/commit', info: 'https://explorer.oys.bio/api/names', difficulty: 18, commitBits: 18 },
};

// whether a names contract VERSION ("1.5.0") is 1.5 or later: cancel unused signatures (useNonce), the Register signature binds
// the reservation secret, the price follows the primary name, a received name never becomes primary. '' (not read) is not.
export const namesV15 = (v) => /^(1\.([5-9]|\d\d)|[2-9]|\d\d)\./.test(String(v || ''));
// 1.6.0 or later (OYS-1172, OYS-1180): only the registrant of a free name renews it free (else NotRegistrant); its holder can
// make it permanent with makePermanent, paying exactly the fee once; a name burnt in a block cannot be registered again in
// that block (RemintSameBlock: a call in the block right after a release may still see it; the next block passes)
export const namesV16 = (v) => /^(1\.([6-9]|\d\d)|[2-9]|\d\d)\./.test(String(v || ''));
// the selector of RemintSameBlock() and whether an error (or its causes) carries it
export const REMINT_SAME_BLOCK = keccak256(stringToHex('RemintSameBlock()')).slice(0, 10);
export function isRemintSameBlock(e) {
  for (let x = e, i = 0; x && i < 10; x = x.cause, i++) {
    const d = typeof x.data === 'string' ? x.data : x.data && typeof x.data.data === 'string' ? x.data.data : '';
    if (d.toLowerCase().startsWith(REMINT_SAME_BLOCK) || /RemintSameBlock/.test(String(x.message || '')) || String(x.message || '').toLowerCase().includes(REMINT_SAME_BLOCK)) return true;
  }
  return false;
}
// the words for a free name this account received (1.6.0): it does not renew free; it can be kept for the fee, once
export const notRegistrantText = (name, fee, symbol) => `${name} came to this account from another one, so it does not renew free: only the account that registered it renews it free. Keep it forever for ${fee} ${symbol} once (Keep forever), or it runs out on its date. Nothing was signed.`;
// The most requests the wallet sends the relay for one registration (review NR3-06): the relay takes 20 an hour per address,
// and the wallet waits for the reservation's blocks before the first one, so a refusal as "still too new" is rare.
export const RELAY_TRIES = 3;

// The most reservation work the wallet does for the relay (2^24 hashes): a server that asks for more gets nothing, so a
// wrong or hostile answer cannot keep the wallet busy for ever.
export const MAX_COMMIT_BITS = 24;
// The relay's proof of work for a reservation (SR-01): { bits, day }. `info` is the answer of GET /api/names, or null when it
// could not be read: its relay.commitWork counts only when it is for this contract and chain, else the built-in commitBits
// apply. day is the UTC day number; the server's is taken when it is within a day of this device's clock.
export function commitWorkOf(info, c, chainId, nowMs = Date.now()) {
  const local = Math.floor(nowMs / 86400000);
  const w = info && info.relay && info.relay.commitWork;
  const same = !!(info && c && String(info.contract || '').toLowerCase() === String(c.contract || '').toLowerCase() && Number(info.chainId) === Number(chainId));
  let bits = c ? Number(c.commitBits) || 0 : 0;
  let day = local;
  if (same && w && Number.isInteger(w.bits) && w.bits >= 0) {
    if (w.bits > MAX_COMMIT_BITS) throw new Error('The name service asks for more work than this wallet does. Nothing was sent.');
    bits = w.bits;
    if (Number.isInteger(w.utcDay) && Math.abs(w.utcDay - local) <= 1) day = w.utcDay;
  }
  return { bits, day };
}

// the registry of a network, or null: only the built-in OysBio networks, and only once their contract is set
export function namesOf(n) {
  const c = n && n.oysbio && NAMES[n.key];
  return c && /^0x[0-9a-fA-F]{40}$/.test(c.contract) ? c : null;
}

export const NAMES_READ_ABI = [
  { type: 'function', name: 'heldBy', stateMutability: 'view', inputs: [{ name: 'addr', type: 'address' }], outputs: [{ name: 'name', type: 'string' }, { name: 'expiry', type: 'uint64' }] },
  { type: 'function', name: 'addressOf', stateMutability: 'view', inputs: [{ name: 'name', type: 'string' }], outputs: [{ name: '', type: 'address' }] },
  { type: 'function', name: 'statusOf', stateMutability: 'view', inputs: [{ name: 'name', type: 'string' }], outputs: [{ name: 'status', type: 'uint8' }, { name: 'owner', type: 'address' }, { name: 'expiry', type: 'uint64' }, { name: 'conflict', type: 'string' }] },
  { type: 'function', name: 'nonces', stateMutability: 'view', inputs: [{ name: '', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'difficulty', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint8' }] },
  { type: 'function', name: 'expiryOf', stateMutability: 'view', inputs: [{ name: 'name', type: 'string' }], outputs: [{ name: '', type: 'uint64' }] },
  { type: 'function', name: 'namesOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }, { name: 'start', type: 'uint256' }, { name: 'max', type: 'uint256' }], outputs: [{ name: 'names', type: 'string[]' }, { name: 'expiries', type: 'uint64[]' }, { name: 'total', type: 'uint256' }] },
  { type: 'function', name: 'fee', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'registrationFee', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: '', type: 'uint256' }] },
  { type: 'function', name: 'isPermanent', stateMutability: 'view', inputs: [{ name: 'name', type: 'string' }], outputs: [{ name: '', type: 'bool' }] },
  // contract 1.6.0: the address that registered a free name (its token id as bytes32); only it renews the name free
  { type: 'function', name: 'registrant', stateMutability: 'view', inputs: [{ name: '', type: 'bytes32' }], outputs: [{ name: '', type: 'address' }] },
  { type: 'function', name: 'freeRenewalFrom', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ name: '', type: 'uint64' }] },
  { type: 'function', name: 'VERSION', stateMutability: 'view', inputs: [], outputs: [{ name: '', type: 'string' }] },
];

// the calls an account sends itself (a further name, the primary name, a transfer, 1.6.0 Keep forever). A renewal is always free of the fee and
// goes by the relay; only a name the account received by a transfer in its current period is renewed by the account itself
// (the relay answers 409 for it, SR-04): still no fee, the account pays only the network fee (renew is not payable)
export const NAMES_WRITE_ABI = [
  { type: 'function', name: 'commit', stateMutability: 'nonpayable', inputs: [{ name: 'commitment', type: 'bytes32' }], outputs: [] },
  { type: 'function', name: 'register', stateMutability: 'payable', inputs: [{ name: 'name', type: 'string' }, { name: 'powNonce', type: 'uint256' }, { name: 'secret', type: 'bytes32' }], outputs: [{ name: '', type: 'uint64' }] },
  { type: 'function', name: 'renew', stateMutability: 'nonpayable', inputs: [{ name: 'name', type: 'string' }, { name: 'powNonce', type: 'uint256' }], outputs: [{ name: '', type: 'uint64' }] },
  { type: 'function', name: 'setPrimary', stateMutability: 'nonpayable', inputs: [{ name: 'name', type: 'string' }], outputs: [] },
  { type: 'function', name: 'safeTransferFrom', stateMutability: 'nonpayable', inputs: [{ name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'tokenId', type: 'uint256' }], outputs: [] },
  // contract 1.5.0 (review IR-4): voids every name signature of the account that is not used yet
  { type: 'function', name: 'useNonce', stateMutability: 'nonpayable', inputs: [], outputs: [] },
  // contract 1.6.0 (OYS-1180): the holder of a free name that has not run out pays exactly the fee once; it never expires then
  { type: 'function', name: 'makePermanent', stateMutability: 'payable', inputs: [{ name: 'name', type: 'string' }], outputs: [] },
];

// the name inside an ERC-721 token id of the names contract (its characters, left-aligned in 32 bytes), or '' if none
export function nameOfTokenId(id) {
  let h;
  try { h = BigInt(id).toString(16).padStart(64, '0'); } catch { return ''; }
  if (h.length !== 64) return '';
  let s = '';
  for (let i = 0; i < 64; i += 2) {
    const b = parseInt(h.slice(i, i + 2), 16);
    if (!b) { if (/[^0]/.test(h.slice(i))) return ''; break; }
    s += String.fromCharCode(b);
  }
  return isValidName(s) && nameTokenId(s) === BigInt(id) ? s : '';
}

// The warning for a transfer of a name, the same in the wallet's own Transfer screen and on any site's request.
export const transferWarning = (name, to) => `After this, payments sent to ${name} go to ${to}.`;

// A site's transaction that moves or lets somebody move a name of the built-in contract (NAMES-05, 1.3.0): the name and the
// strong warning, or null. d is what core/requests.js read from the data (describeLocal); c the registry of the network.
export function nameCallNote(d, c, tx) {
  if (!d || !c || !tx || !tx.to || String(tx.to).toLowerCase() !== c.contract.toLowerCase()) return null;
  const id = d.action === 'nft' ? d.ids && d.ids[0] : d.action === 'transfer' || d.action === 'approve' ? d.amount : null;
  if (d.action === 'approveAll') return d.approved ? { name: '', text: `This lets ${d.operator} move every wallet name this account holds. Whoever moves a name decides where payments sent to it go.` } : null;
  const name = id == null ? '' : nameOfTokenId(id);
  if (!name) return null;
  if (d.action === 'approve') return { name, text: `This lets ${d.spender} take the wallet name ${name} at any time. Whoever takes it decides where payments sent to ${name} go.` };
  return { name, text: transferWarning(name, d.to) };
}

export const NAME_STATUS = ['invalid', 'reserved', 'available', 'active', 'grace', 'lookalike'];

// what one status means to the person typing, in plain words
export function statusWords(s, name) {
  switch (s && s.status) {
    case 'available': return { tone: 'good', text: `${name} is free` };
    case 'active': return { tone: 'bad', text: `${name} is taken` };
    case 'grace': return { tone: 'bad', text: `${name} is taken (its holder can still renew it)` };
    case 'lookalike': return { tone: 'bad', text: `Too close to ${s.conflict || 'a name in use'}, which is taken` };
    case 'reserved': return { tone: 'bad', text: `${name} is reserved` };
    default: return { tone: 'bad', text: '5 to 10 letters (a-z) or digits (0-9), nothing else' };
  }
}

// what a person typed in "To": an address, a name, or neither
export function recipientKind(text) {
  const t = String(text || '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) return { kind: 'address', address: t };
  const name = parseNameInput(t);
  return name ? { kind: 'name', name } : { kind: 'none' };
}

// An expiry as the background hands it to the popup: a bought name's (type(uint64).max) as its exact decimal string, so it
// never turns into a date; any other as a number of seconds.
export const shownExpiry = (x) => (isPermanentExpiry(x) ? NAME_PERMANENT.toString() : Number(x || 0));

// the date a name runs out, and the days left (negative in the grace period); a bought name never expires
export function expiryWords(expiry, now = Date.now()) {
  if (isPermanentExpiry(expiry)) return 'Never expires';
  const ms = Number(expiry) * 1000;
  if (!ms) return '';
  const days = Math.floor((ms - now) / 86400000);
  const date = new Date(ms).toISOString().slice(0, 10);
  return days >= 0 ? `Runs until ${date} (${days} day${days === 1 ? '' : 's'})` : `Ran out on ${date}: renew within ${30 + days} days or it is freed`;
}

// A site asking the wallet to sign an OysBio Names message (eth_signTypedData_v4). A Release signature lets whoever holds
// it free the name, and then anybody can take it and receive what is sent to it; a Register or Renew signature is only
// useful to the OysBio pages. So only the OysBio sites may ask, only for the built-in contract of the chain named in the
// message, and only for a request that runs out within a day (internal security review 24 Dec 2026, NAMES-05).
// Returns null for any other typed data, else { refuse } or { ok: true, kind }.
// email.oys.bio registers names for OysBio Mail with the same free relay (Commit and Register signatures, an hour ahead):
// added as one more exact https origin, no wildcard (audit 25 Dec 2026, E3).
export const NAMES_ORIGINS = ['https://app.oys.bio', 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio', 'https://email.oys.bio'];
const CHAIN_KEY = { 69797: 'mainnet', 69798: 'testnet' };
const squash = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
export function namesTyped(t, origin, now = Math.floor(Date.now() / 1000)) {
  const d = (t && t.domain) || {};
  const vc = String(d.verifyingContract || '').toLowerCase();
  const ours = Object.values(NAMES).some((x) => x.contract && x.contract.toLowerCase() === vc);
  if (!ours && squash(d.name) !== 'oysbionames') return null;
  if (!NAMES_ORIGINS.includes(origin)) return { refuse: 'Only app.oys.bio, explorer.oys.bio and email.oys.bio may ask for an OysBio Names signature: with it a site could free your name and let somebody else take it. Nothing was signed.' };
  const c = NAMES[CHAIN_KEY[Number(d.chainId)]];
  if (!c || !c.contract || c.contract.toLowerCase() !== vc) return { refuse: 'This OysBio Names request is not for the names contract of this network. Nothing was signed.' };
  const deadline = Number(t.message && t.message.deadline);
  if (!Number.isFinite(deadline) || deadline > now + 86400) return { refuse: 'This OysBio Names request would stay valid for longer than a day. Nothing was signed.' };
  return { ok: true, kind: String(t.primaryType || '') };
}

export { shortAddress, isPermanentExpiry, NAME_PERMANENT };
