// The wallet's notifications (0.10.0): what came in for the account while the chat and the private balance were closed. A message of
// OysBio Chat (public, or locked for this account), a private transfer received, or one that waits for the account. This file only sorts,
// counts and words; background.js asks the explorer, and the libraries of the app open what needs a key.
//   - The list stays in the browser's memory (chrome.storage.session) and is gone when the browser closes: it names who wrote to whom.
//   - What has been seen is kept as numbers: the newest block of the messages, and, sealed with the key of the wallet's password, the newest
//     private note. A first look at an account only sets them: nothing that came before the wallet looked is announced.
//   - An alert of the computer never holds the text of a message, not even of a public one: anybody can write anything to an address.
import { sha256 } from '@noble/hashes/sha2';
import { hmac } from '@noble/hashes/hmac';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils';

export const MOST_ITEMS = 50;
// OYS-782: a block the explorer names beyond the head of the wallet's own node (plus this margin) is not believed: it would put the marker so far
// ahead that no later message is announced.
export const HEAD_MARGIN = 64;
export const KINDS = ['public', 'private', 'transfer', 'waiting', 'mail'];
const isAddr = (a) => /^0x[0-9a-f]{40}$/.test(String(a || ''));
const short = (a) => (isAddr(a) ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');

// OYS-820: the id of an entry is an HMAC-SHA256 of its natural key under a random salt of this device (kept in storage.local), so what an alert
// or the list holds does not show an amount, a place in the book or a transaction hash. Same device and same key: same id, so nothing is
// announced twice; another device: another id.
export const newSalt = () => bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
export const alertId = (salt, key) => bytesToHex(hmac(sha256, hexToBytes(String(salt)), utf8ToBytes(String(key)))).slice(0, 32);

// the name under which what was seen of an account is kept: not the address itself
export const markOf = (chainId, address) => bytesToHex(sha256(utf8ToBytes(`oysbio-wallet inbox v1|${chainId}|${String(address).toLowerCase()}`))).slice(0, 24);

// The newest messages to `me` as the explorer lists them (/api/chat/messages?dir=in, and /api/chat/sealed once opened), against the newest
// block seen before. -> { items, seen } ; seen is the newest block now. mark null: the first look, which announces nothing.
// open(raw) -> null (not for me), or { from, public, text } of a message.
export function chatFinds(raws, { me, chainId, mark, open, kind = 'in', head = null, salt = null }) {
  const mine = String(me).toLowerCase();
  const cap = Number.isSafeInteger(head) && head >= 0 ? head + HEAD_MARGIN : Infinity;
  raws = raws.filter((m) => (Number(m.block) || 0) <= cap);
  const newest = raws.reduce((b, m) => Math.max(b, Number(m.block) || 0), 0);
  const seen = Math.min(Math.max(Number(mark) || 0, newest), cap); // a marker that was kept too far ahead (before this check) comes back to the head
  if (mark === null || mark === undefined) return { items: [], seen };
  const items = [];
  for (const m of raws) {
    if (!(Number(m.block) > mark)) continue;
    const o = open(m);
    if (!o || o.from === mine) continue; // not for me, or written by me
    if (kind === 'in' && String(m.to).toLowerCase() !== mine) continue;
    items.push({
      id: idOf(salt, chainId, 'chat', `${String(m.tx).toLowerCase()}:${Number(m.log) || 0}`), kind: o.public ? 'public' : 'private', chainId, account: mine,
      from: isAddr(o.from) ? o.from : null, block: Number(m.block), preview: o.public ? preview(o.text) : '', paid: m.value && m.value !== '0' ? String(m.value) : '0',
    });
  }
  return { items, seen };
}

export const idOf = (salt, chainId, kind, key) => (salt ? `${chainId}:${kind}:${alertId(salt, `${chainId}|${kind}|${key}`)}` : `${chainId}:${kind}:${key}`);

// private notes received (history items of the app's shielded-client.js, kind 'received'), against the newest place seen before
export function transferFinds(history, { me, chainId, mark, format, salt = null }) {
  const got = history.filter((h) => h.kind === 'received' || h.kind === 'waiting');
  const newest = got.reduce((b, h) => Math.max(b, Number(h.pos) || 0), -1);
  const seen = Math.max(Number.isSafeInteger(mark) ? mark : -1, newest);
  if (!Number.isSafeInteger(mark)) return { items: [], seen };
  const items = got.filter((h) => Number(h.pos) > mark).map((h) => ({
    id: idOf(salt, chainId, 'transfer', h.pos), kind: 'transfer', chainId, account: String(me).toLowerCase(), from: isAddr(h.from) ? h.from : null, amount: format(h.v), at: h.time,
  }));
  return { items, seen };
}

// what waits for the account in the vault (a private transfer to an address that had no private address yet): more than before
export function waitingFind(amount, { me, chainId, mark, format, salt = null }) {
  const now = BigInt(amount || 0), was = mark === null || mark === undefined ? null : BigInt(mark);
  if (was === null || now <= was) return { items: [], seen: now.toString() };
  return { items: [{ id: idOf(salt, chainId, 'waiting', `${String(me).toLowerCase()}:${now}`), kind: 'waiting', chainId, account: String(me).toLowerCase(), amount: format(now - was) }], seen: now.toString() };
}

// the list: new ones first, one entry per id, at most MOST_ITEMS
export function addItems(list, fresh, at = Date.now()) {
  const known = new Set(list.map((i) => i.id)), add = fresh.filter((i) => !known.has(i.id)).map((i) => ({ ...i, found: at, read: false }));
  return [...add.reverse(), ...list].slice(0, MOST_ITEMS);
}
export const unread = (list) => list.filter((i) => !i.read).length;
export const badgeText = (list) => { const n = unread(list); return n ? (n > 99 ? '99+' : String(n)) : ''; };
// read: what the user opened (a network and a screen: the chat reads the messages, the private page the transfers)
// WP3: the list of the account that is selected; every entry carries its account
export const forAccount = (list, address) => { const me = String(address || '').toLowerCase(); return list.filter((i) => !i.account || i.account === me); };
export function markRead(list, { chainId, view, account }) {
  const kinds = view === 'chat' ? ['public', 'private'] : view === 'private' ? ['transfer', 'waiting'] : view === 'mail' ? ['mail'] : KINDS;
  return list.map((i) => ((chainId === undefined || i.chainId === chainId) && (account === undefined || !i.account || i.account === String(account).toLowerCase()) && kinds.includes(i.kind) ? { ...i, read: true } : i));
}

const NETS = { 69797: { name: 'OysBio Chain', symbol: 'OYS' }, 69798: { name: 'OysBio Testnet', symbol: 'tOYS' } };
const boxOf = (item) => (/^[a-z0-9]{5,10}$/.test(String(item.box || '')) ? item.box : '');
// the words of an entry: in the wallet's list and in an alert of the computer (which never shows a message's text)
export function wordsOf(item) {
  const n = NETS[item.chainId] || { name: 'OysBio', symbol: 'OYS' }, who = item.from ? ` from ${short(item.from)}` : '';
  if (item.kind === 'public') return { title: `Public message${who}`, line: item.preview || '', net: n.name };
  if (item.kind === 'private') return { title: `Private message${who}`, line: 'Locked: only you can open it, in Chat.', net: n.name };
  // OysBio Mail (0.10.21): never the sender, the subject or the text, here or in an alert; only the mailbox it came to
  if (item.kind === 'mail') return { title: 'New email', line: boxOf(item) ? `For ${boxOf(item)}@oys.bio` : 'In your OysBio mailbox', net: n.name };
  if (item.kind === 'transfer') return { title: `Private transfer received: ${item.amount} ${n.symbol}`, line: item.from ? `From ${short(item.from)}, by its private address.` : 'In your private balance.', net: n.name };
  return { title: `A private transfer waits for you: ${item.amount} ${n.symbol}`, line: 'So the private service says. Open Private to check it and make it yours.', net: n.name };
}
// An alert of the computer can show on a locked screen and stays in its history, outside the wallet: for what is private it names neither the
// writer nor the amount (internal review 21 Dec 2026). A public message names its writer, as the chain does.
const PRIVATE_ALERT = {
  private: ['Private message', 'Open Chat in OysBio Wallet to read it.'],
  transfer: ['Private transfer received', 'Open Private in OysBio Wallet to see it.'],
  waiting: ['A private transfer waits for you', 'Open Private in OysBio Wallet to make it yours.'],
};
export const alertOf = (item) => {
  const w = wordsOf(item);
  if (item.kind === 'public') return { title: w.title, message: `On ${w.net}. Open Chat in OysBio Wallet to read it.` };
  if (item.kind === 'mail') return { title: 'New email', message: `${boxOf(item) ? `For ${boxOf(item)}@oys.bio. ` : ''}Open Email in OysBio Wallet to read it.` };
  const [title, line] = PRIVATE_ALERT[item.kind] || PRIVATE_ALERT.private;
  return { title, message: `${line} ${w.net}.` };
};
// several at one look: one alert
export const alertOfMany = (items) => {
  if (items.length && items.every((i) => i && i.kind === 'mail')) {
    const boxes = [...new Set(items.map(boxOf))];
    return { title: `${items.length} new emails`, message: `${boxes.length === 1 && boxes[0] ? `For ${boxes[0]}@oys.bio. ` : ''}Open Email in OysBio Wallet to read them.` };
  }
  const words = items.some((i) => i && i.kind === 'mail') ? 'Messages, email or private transfers' : 'Messages or private transfers';
  return { title: `${items.length} new in OysBio Wallet`, message: `${words}. Open the wallet to see them.` };
};

// a public text, shortened and without characters that turn the line around
export const preview = (text) => {
  const t = String(text || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > 90 ? `${t.slice(0, 90)}…` : t;
};
