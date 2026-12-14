// What a web page may ask of the private transactions (0.8.0, Testnet). Pure functions: the background asks them before a
// request is shown and again before anything is signed.
//
// 1. The text that makes the history key ("Open my private OYS history", API.md section 4). Its signature is a secret:
//    whoever has it reads the whole private history. Only https://app.oys.bio may ask for it, only with the exact text
//    for the account in use. Every other request that contains that text is refused, however it is written: other case
//    or spacing, look-alike letters, hidden characters, as bytes, as hex, base64 or escapes inside the text, or inside
//    typed data. (Only the exact bytes give the key; the variants are refused because nothing honest asks for them.)
// 2. Typed data of the private book (its domain is the private vault). It is signed only when the wallet can build the
//    very same hash from the fields it shows, so the screen says what is signed. The order that registers a history key
//    is signed only for app.oys.bio and only for the key this wallet makes itself: any other key would let its holder
//    read the history.
import { hexToBytes, hashTypedData } from 'viem/utils';
import { VAULT, NETWORKS, LIMITS, historyKeyText, checkOrder, typedData, orderHash, formatAmount, recipientProblem, amountProblem } from './private-tx-core.js';

export const PRIVATE_CHAIN = 69798;
export const PRIVATE_ORIGIN = 'https://app.oys.bio';
export const isVault = (a) => String(a ?? '').toLowerCase() === VAULT;

const MAX_AHEAD = 900 + 60; // seconds; a minute for a clock that is off
const REFUSE_TEXT = `Only ${PRIVATE_ORIGIN} may ask for the text that opens the private OYS history. Nothing was signed.`;
const REFUSE_FORM = 'This is not the text OysBio Wallet knows for opening the private OYS history. Nothing was signed.';
const REFUSE_ORDER = 'This is not an order of the private book that OysBio Wallet can read. Nothing was signed.';

// letters of other scripts that look like Latin ones
const LOOKS = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ӏ: 'l', к: 'k', м: 'm', т: 't', в: 'b', н: 'h', г: 'r', п: 'n', ν: 'v', α: 'a', ο: 'o', ρ: 'p', υ: 'u', ι: 'i', τ: 't', κ: 'k', η: 'n', γ: 'y', ѵ: 'v', ı: 'i', ɡ: 'g', ɑ: 'a', ʏ: 'y', ո: 'n', հ: 'h', օ: 'o', ս: 'u', ѡ: 'w', ʜ: 'h', ʀ: 'r', ᴛ: 't', ꜱ: 's', ɪ: 'i', ᴘ: 'p', ᴇ: 'e', ɴ: 'n', ᴍ: 'm', ᴠ: 'v', ᴀ: 'a', ᴏ: 'o', ø: 'o', đ: 'd', ł: 'l' };
/** Letters and digits only, lower case, look-alikes as Latin: spacing, punctuation and hidden characters do not count. */
export const squash = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^\x00-\x7f]/g, (c) => LOOKS[c] || '').replace(/[^a-z0-9]/g, '');
const MARKS = ['openmyprivateoyshistory', 'thissignaturemakesthekeythatreadsit', 'oysbioprivatekey'];
const marked = (s) => { const t = squash(s); return MARKS.some((m) => t.includes(m)); };

const utf8 = (bytes) => new TextDecoder('utf-8').decode(bytes);
function bytesOfHex(s) {
  const h = s.replace(/0x|\\x|[\s,:-]/gi, '');
  return h.length >= 32 && h.length % 2 === 0 && /^[0-9a-f]+$/i.test(h) ? hexToBytes(`0x${h}`) : null;
}
function bytesOfBase64(s) {
  const b = s.replace(/\s/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  if (b.length < 24 || b.length % 4 === 1 || !/^[A-Za-z0-9+/]+$/.test(b)) return null;
  try { return Uint8Array.from(atob(b), (c) => c.charCodeAt(0)); } catch { return null; }
}
const unescapeText = (s) => s
  .replace(/\\u\{?([0-9a-f]{4,6})\}?/gi, (m, h) => { const n = parseInt(h, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
  .replace(/&#x([0-9a-f]{1,6});?/gi, (m, h) => { const n = parseInt(h, 16); return n <= 0x10ffff ? String.fromCodePoint(n) : ''; })
  .replace(/&#(\d{1,7});?/g, (m, d) => (Number(d) <= 0x10ffff ? String.fromCodePoint(Number(d)) : ''))
  .replace(/%([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16)));
/** Does this text, or anything it plainly encodes, contain the text of the history key? */
export function readsAsHistoryText(text, depth = 0) {
  const s = String(text ?? '');
  if (marked(s)) return true;
  if (depth >= 4 || s.length > 20000) return false;
  const inner = [bytesOfHex(s), bytesOfBase64(s)].filter(Boolean).map(utf8);
  const plain = unescapeText(s);
  if (plain !== s) inner.push(plain);
  return inner.some((x) => readsAsHistoryText(x, depth + 1));
}

/**
 * A personal_sign request, as the bytes that would be signed (hex). Returns null when it has nothing to do with the
 * history key, { refuse } when it must not be signed, { owner, number } when it is the exact text asked by the app.
 */
export function historyTextRequest(data, origin) {
  let bytes;
  try { bytes = hexToBytes(data); } catch { return null; }
  const text = utf8(bytes);
  if (!readsAsHistoryText(text)) return null;
  if (origin !== PRIVATE_ORIGIN) return { refuse: REFUSE_TEXT };
  const m = /\n(0x[0-9a-fA-F]{40})\n[\s\S]*\nNonce: oysbioprivatekey([1-9]\d{0,2})\n/.exec(text);
  if (m) {
    try {
      const want = new TextEncoder().encode(historyKeyText(m[1], PRIVATE_CHAIN, Number(m[2])));
      if (want.length === bytes.length && want.every((b, i) => b === bytes[i])) return { owner: m[1].toLowerCase(), number: Number(m[2]) };
    } catch { /* not an address: not the exact text */ }
  }
  return { refuse: REFUSE_FORM };
}

const strings = (v, out = [], depth = 0) => {
  if (depth > 12 || out.length > 5000) return out;
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out, depth + 1));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out, depth + 1); }
  return out;
};
const lc = (v) => String(v ?? '').toLowerCase();
const count = (v) => (/^\d{1,16}$/.test(String(v ?? '')) && Number.isSafeInteger(Number(v)) ? Number(v) : NaN);

/**
 * Typed data asked by a page. Returns null when it has nothing to do with private transactions, { refuse } when it must
 * not be signed, or what is signed, for the screen: { kind: 'one' | 'many' | 'withdraw' | 'key', from, recipients,
 * count, total, fee, number, key, action, typed }. `typed` is the wallet's own object with the same hash: that one is
 * signed. recipients is null when the page sent a list of recipients only as its hash. An order that stays valid for
 * longer than the 15 minutes the service allows is refused: a page could keep its signature and use it on a later day.
 */
export function privateTyped(t, origin, now = Math.floor(Date.now() / 1000)) {
  const all = strings(t && { m: t.message, d: t.domain, p: t.primaryType, r: t.recipients });
  if (all.some((s) => readsAsHistoryText(s)) || marked(all.join('')) || marked(strings(Object.values((t && t.message) || {}).map((v) => (typeof v === 'object' ? '' : v))).join(''))) return { refuse: origin === PRIVATE_ORIGIN ? REFUSE_FORM : REFUSE_TEXT };
  const d = (t && t.domain) || {};
  if (!isVault(d.verifyingContract) && squash(d.name) !== 'oysbioprivatetransactions') return null;
  try {
    const m = t.message;
    const tail = { nonce: count(m.nonce), deadline: count(m.deadline), salt: lc(m.salt) };
    const { EIP712Domain, ...types } = t.types;
    const asked = hashTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: m });
    if (tail.deadline > now + MAX_AHEAD) return { refuse: 'This order would stay valid for longer than 15 minutes: a site could keep it and use it later. Nothing was signed.' };
    const is = (order) => { checkOrder(order); return orderHash(order, PRIVATE_CHAIN) === asked; };
    if (t.primaryType === 'PrivateSend' || t.primaryType === 'PrivateWithdrawal') {
      const out = t.primaryType === 'PrivateWithdrawal';
      const order = { type: out ? 'withdraw' : 'one', from: lc(m.from), to: lc(m.to), amount: String(m.amount), ...(out ? { fee: String(m.fee) } : {}), ...tail };
      if (!is(order)) return { refuse: REFUSE_ORDER };
      const typed = typedData(order, PRIVATE_CHAIN);
      return { kind: out ? 'withdraw' : 'one', from: order.from, recipients: [[typed.message.to, order.amount]], count: 1, total: order.amount, fee: out ? order.fee : null, action: typed.message.action, typed };
    }
    if (t.primaryType === 'PrivateSendMany') {
      const n = count(m.recipients);
      const total = String(m.total);
      if (Array.isArray(t.recipients)) {
        const order = { type: 'many', from: lc(m.from), recipients: t.recipients.map((r) => [lc(r && r[0]), String(r && r[1])]), ...tail };
        if (!is(order)) return { refuse: 'The list of recipients is not the one in the order. Nothing was signed.' };
        const typed = typedData(order, PRIVATE_CHAIN);
        return { kind: 'many', from: order.from, recipients: order.recipients, count: order.recipients.length, total: typed.message.total, fee: null, action: typed.message.action, typed };
      }
      // only the hash of the list: the wallet cannot show who is paid, so only the app may ask, and the screen says it
      if (origin !== PRIVATE_ORIGIN) return { refuse: 'This order hides its recipients: the wallet cannot show who is paid. Nothing was signed. A site can use oys_sendPrivateTransaction with the list.' };
      if (!(n >= 2 && n <= LIMITS.maxRecipients) || !/^[1-9]\d{0,26}$/.test(total) || !/^0x[0-9a-f]{64}$/.test(lc(m.list))) return { refuse: REFUSE_ORDER };
      const typed = typedData({ type: 'many', from: lc(m.from), recipients: [[VAULT, '0']], ...tail }, PRIVATE_CHAIN);
      Object.assign(typed.message, { action: `Send ${formatAmount(total)} OYS privately to ${n} wallets`, recipients: String(n), total, list: lc(m.list) });
      const { EIP712Domain: own, ...mine } = typed.types;
      if (hashTypedData({ ...typed, types: mine }) !== asked) return { refuse: REFUSE_ORDER };
      return { kind: 'many', from: lc(m.from), recipients: null, count: n, total, fee: null, action: typed.message.action, typed };
    }
    if (t.primaryType === 'PrivateHistoryKey') {
      if (origin !== PRIVATE_ORIGIN) return { refuse: `Only ${PRIVATE_ORIGIN} may register a history key: its holder can read every private transaction of the account. Nothing was signed.` };
      const order = { type: 'key', owner: lc(m.owner), key: lc(m.key), number: count(m.number), time: count(m.time) };
      if (!is(order)) return { refuse: REFUSE_ORDER };
      const typed = typedData(order, PRIVATE_CHAIN);
      return { kind: 'key', from: order.owner, recipients: null, count: 0, total: null, fee: null, number: order.number, key: order.key, action: typed.message.action, typed };
    }
  } catch { /* not readable */ }
  return { refuse: REFUSE_ORDER };
}

/**
 * The parameter of oys_sendPrivateTransaction from a page: { from?, to, amount } or { from?, recipients: [[address,
 * amount], …] }, amounts as whole numbers of wei in decimal digits, as in the order itself. Returns { from, recipients }
 * with the addresses as they were written, or throws a text for the page. Nothing in it depends on the private balance.
 */
export function pagePrivateSend(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new Error('oys_sendPrivateTransaction needs { to, amount } or { recipients: [[address, amount], …] }, with amounts in wei as decimal text.');
  const from = p.from == null ? null : String(p.from);
  if (from !== null && !/^0x[0-9a-fA-F]{40}$/.test(from)) throw new Error('from is not an address.');
  const list = p.recipients === undefined ? [[p.to, p.amount]] : p.recipients;
  if (p.recipients !== undefined && (p.to !== undefined || p.amount !== undefined)) throw new Error('Send either to and amount, or recipients.');
  return { from: from && from.toLowerCase(), recipients: checkRecipients(list, from) };
}

/** Checks a list of [address, wei as decimal text]; returns it with every address as it was written. Throws with a line. */
export function checkRecipients(list, self) {
  if (!Array.isArray(list) || !list.length) throw new Error('Enter at least one recipient.');
  if (list.length > LIMITS.maxRecipients) throw new Error(`At most ${LIMITS.maxRecipients} recipients in one send.`);
  const seen = new Set();
  return list.map((r, i) => {
    const at = list.length > 1 ? `Recipient ${i + 1}: ` : '';
    if (!Array.isArray(r) || r.length !== 2 || typeof r[0] !== 'string' || typeof r[1] !== 'string' || !/^(0|[1-9]\d{0,26})$/.test(r[1])) throw new Error(`${at}an address and an amount in wei as decimal text are needed.`);
    const problem = recipientProblem(r[0], { self: self || undefined }) || amountProblem(BigInt(r[1]));
    if (problem) throw new Error(at + problem);
    const a = r[0].trim().toLowerCase();
    if (seen.has(a)) throw new Error(`${at}this address is in the list twice.`);
    seen.add(a);
    return [r[0].trim(), r[1]];
  });
}

export const PRIVATE_NET = NETWORKS[PRIVATE_CHAIN];
