// OysBio Names in the wallet (0.10.12): where the registry is on each network, and the small pure pieces the
// popup and the background share. A name is optional: with no contract on a network (Mainnet until its address is
// filled in here) the wallet shows nothing of it, and a wallet without a name works exactly as before.
import { parseNameInput, shortAddress } from './names.js';

export const NAMES = {
  testnet: { contract: '0x28e0d9d44809b847f589f3d75148a9a55db8c1a4', relay: 'https://explorer-testnet.oys.bio/api/names/relay', difficulty: 18 },
  mainnet: { contract: '', relay: 'https://explorer.oys.bio/api/names/relay', difficulty: 0 },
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

export { shortAddress };
