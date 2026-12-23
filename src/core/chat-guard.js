// OysBio Chat in the wallet (0.10.0). What the background lets the wallet's own chat page have signed, and what it refuses to sites.
//   - The fixed key text (word for word the text of explorer/web/src/lib/chat-crypto.js, keyText): its signature makes the chat keys of an
//     account, which open its messages and write in its name. Sites get it signed only on app.oys.bio and the two explorers.
//   - Two calls of the chat contract of the network, pinned here: setKey(bytes) with a key of the one shape, and send(address, bytes).
import { decodeFunctionData, hexToString, isAddress, isHex, parseAbi, stringToHex } from 'viem';
import { squash } from './private-guard.js';

export const CHAT = { 69797: '0x577560e8de875c80d0cc69f85d147a380377fd68', 69798: '0x19e974916bc8fc45df746afd141d7ebbd6b2a4bc' };
export const CHAT_ORIGINS = ['https://app.oys.bio', 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio'];
export const KEY_BYTES = 1 + 32 + 32 + 1184; // version, X25519, Ed25519, ML-KEM-768 (chat-crypto.js)
export const PUBLIC_HEAD = 'oysbio-chat public v1\n';
const MOST_DATA = 8192; // a locked message is 4,398 bytes, a public one less than 2,100
const ABI = parseAbi(['function setKey(bytes key)', 'function send(address to, bytes data) payable']);

export function chatKeyText(address) {
  if (!isAddress(String(address || ''))) throw new Error('chatKeyText: address');
  return [
    'OysBio Chat key',
    '',
    'Sign this text to open your chat on this device. It costs nothing and sends no transaction.',
    'Sign it only on app.oys.bio or explorer.oys.bio: a site that has this signature can read your messages and write in your name.',
    '',
    `Address: ${address.toLowerCase()}`,
    'Version: 1',
  ].join('\n');
}

// Any text that reads like the chat key text, also with other spaces, letters that look alike or another address in it.
const MARKS = [squash('OysBio Chat key'), squash('a site that has this signature can read your messages')];
export const readsAsChatKeyText = (text) => { const t = squash(text); return MARKS.some((m) => t.includes(m)); };

// personal_sign from a site: null when the text has nothing to do with the chat, else { refuse } or { owner } (the address the text names,
// lower case, when it is the text word for word).
export function chatTextRequest(data, origin) {
  let text;
  try { text = isHex(data) ? hexToString(data) : String(data); } catch { return null; }
  if (!readsAsChatKeyText(text)) return null;
  if (!CHAT_ORIGINS.includes(origin)) return { refuse: `Only app.oys.bio and explorer.oys.bio may ask for the text that opens OysBio Chat: its signature reads your messages and writes in your name. Nothing was signed.` };
  const m = text.match(/\nAddress: (0x[0-9a-f]{40})\n/);
  // byte for byte as well (review 24 Dec 2026, NEW-3): the decoder drops a leading byte order mark, so a text equal after
  // decoding could still be other bytes; the wallet signs the bytes a site sends
  if (!m || text !== chatKeyText(m[1]) || (isHex(data) && String(data).toLowerCase() !== stringToHex(chatKeyText(m[1])))) return { refuse: 'This is not the text of OysBio Chat word for word. Nothing was signed.' };
  return { owner: m[1] };
}

// A call of the chat contract that the wallet's chat page may send: -> { kind: 'key' | 'message', to, public, value } or throws.
export function chatCall(chainId, data, value = '0') {
  if (!CHAT[chainId]) throw new Error('OysBio Chat runs on OysBio Chain and its Testnet only.');
  if (!isHex(data) || data.length > 2 + 2 * (4 + 32 * 4 + MOST_DATA)) throw new Error('This is not a message of OysBio Chat. Nothing was sent.');
  const v = /^\d{1,30}$/.test(String(value)) ? BigInt(value) : -1n;
  if (v < 0n) throw new Error('The amount cannot be read. Nothing was sent.');
  let call;
  try { call = decodeFunctionData({ abi: ABI, data }); } catch { throw new Error('This is not a message of OysBio Chat. Nothing was sent.'); }
  if (call.functionName === 'setKey') {
    const key = call.args[0];
    if (v !== 0n) throw new Error('Publishing a chat key sends no coins. Nothing was sent.');
    if ((key.length - 2) / 2 !== KEY_BYTES || !key.startsWith('0x01')) throw new Error('This is not a chat key of OysBio Chat. Nothing was sent.');
    return { kind: 'key', to: null, public: false, value: 0n, key: key.toLowerCase() };
  }
  const [to, body] = call.args;
  const bytes = (body.length - 2) / 2;
  if (bytes < 1 || bytes > MOST_DATA) throw new Error('This is not a message of OysBio Chat. Nothing was sent.');
  let isPublic = false;
  try { isPublic = hexToString(body).startsWith(PUBLIC_HEAD); } catch { /* locked bytes */ }
  return { kind: 'message', to: to.toLowerCase(), public: isPublic, value: v };
}
