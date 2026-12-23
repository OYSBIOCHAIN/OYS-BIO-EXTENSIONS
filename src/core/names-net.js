// OysBio Names in the wallet (0.10.12): where the registry is on each network, and the small pure pieces the
// popup and the background share. A name is optional: with no contract on a network (Mainnet until its address is
// filled in here) the wallet shows nothing of it, and a wallet without a name works exactly as before.
import { parseNameInput, shortAddress } from './names.js';

export const NAMES = {
  testnet: { contract: '0x33298aa2d92a3e5bae9a49b5e8bf774dbb1fbe2a', relay: 'https://explorer-testnet.oys.bio/api/names/relay', commit: 'https://explorer-testnet.oys.bio/api/names/commit', difficulty: 18 },
  mainnet: { contract: '', relay: 'https://explorer.oys.bio/api/names/relay', commit: 'https://explorer.oys.bio/api/names/commit', difficulty: 0 },
};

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
];

export const NAME_STATUS = ['invalid', 'reserved', 'available', 'active', 'grace', 'lookalike'];

// what one status means to the person typing, in plain words
export function statusWords(s, name) {
  switch (s && s.status) {
    case 'available': return { tone: 'good', text: `${name} is free` };
    case 'active': return { tone: 'bad', text: `${name} is taken` };
    case 'grace': return { tone: 'bad', text: `${name} is taken (its holder can still renew it)` };
    case 'lookalike': return { tone: 'bad', text: `Too close to ${s.conflict || 'a name in use'}, which is taken` };
    case 'reserved': return { tone: 'bad', text: `${name} is reserved` };
    default: return { tone: 'bad', text: '5 to 10 letters or digits, one hyphen inside at most' };
  }
}

// what a person typed in "To": an address, a name, or neither
export function recipientKind(text) {
  const t = String(text || '').trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) return { kind: 'address', address: t };
  const name = parseNameInput(t);
  return name ? { kind: 'name', name } : { kind: 'none' };
}

// the date a name runs out, and the days left (negative in the grace period)
export function expiryWords(expiry, now = Date.now()) {
  const ms = Number(expiry) * 1000;
  if (!ms) return '';
  const days = Math.floor((ms - now) / 86400000);
  const date = new Date(ms).toISOString().slice(0, 10);
  return days >= 0 ? `Free until ${date} (${days} day${days === 1 ? '' : 's'})` : `Ran out on ${date}: renew within ${30 + days} days or it is freed`;
}

// A site asking the wallet to sign an OysBio Names message (eth_signTypedData_v4). A Release signature lets whoever holds
// it free the name, and then anybody can take it and receive what is sent to it; a Register or Renew signature is only
// useful to the OysBio pages. So only the OysBio sites may ask, only for the built-in contract of the chain named in the
// message, and only for a request that runs out within a day (internal security review 24 Dec 2026, NAMES-05).
// Returns null for any other typed data, else { refuse } or { ok: true, kind }.
export const NAMES_ORIGINS = ['https://app.oys.bio', 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio'];
const CHAIN_KEY = { 69797: 'mainnet', 69798: 'testnet' };
const squash = (s) => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
export function namesTyped(t, origin, now = Math.floor(Date.now() / 1000)) {
  const d = (t && t.domain) || {};
  const vc = String(d.verifyingContract || '').toLowerCase();
  const ours = Object.values(NAMES).some((x) => x.contract && x.contract.toLowerCase() === vc);
  if (!ours && squash(d.name) !== 'oysbionames') return null;
  if (!NAMES_ORIGINS.includes(origin)) return { refuse: 'Only app.oys.bio and explorer.oys.bio may ask for an OysBio Names signature: with it a site could free your name and let somebody else take it. Nothing was signed.' };
  const c = NAMES[CHAIN_KEY[Number(d.chainId)]];
  if (!c || !c.contract || c.contract.toLowerCase() !== vc) return { refuse: 'This OysBio Names request is not for the names contract of this network. Nothing was signed.' };
  const deadline = Number(t.message && t.message.deadline);
  if (!Number.isFinite(deadline) || deadline > now + 86400) return { refuse: 'This OysBio Names request would stay valid for longer than a day. Nothing was signed.' };
  return { ok: true, kind: String(t.primaryType || '') };
}

export { shortAddress };
