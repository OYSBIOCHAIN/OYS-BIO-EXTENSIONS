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
// 3. The text that makes the keys of the private balance of version 2 ("Open my private OYS balance", the page
//    app.oys.bio/testnet/shielded; explorer/web/src/lib/shielded-core.js keyText). Its signature can SPEND that balance. The
//    same rule as for the history text: only https://app.oys.bio, only the exact text for the account in use; every other
//    request that contains it is refused in any form, from the app as well.
// 4. The registration of a private address of version 2 (typed data PrivateAddress): payments to the account go to the keys
//    in it. Only the app may ask (it is the page that has the signature of the text above anyway), and the wallet signs its
//    own object, rebuilt from the fields with the fixed sentence.
// 5. The text that takes a balance of version 1 (shielded/ledger/ledger.js claimText). Whoever has the signature can carry it out, so only
//    the app may ask, only on the Testnet, and only for the way back to the same address: with a private address in the text the balance
//    would go to whoever holds its keys, and the wallet could not say who that is. (The page never asks for that: a private address that is
//    registered gets the balance by itself.)
// 6. The key request of the privacy pools (typed data PrivateBalance, app.oys.bio/testnet/privacy; explorer/web/src/lib/
//    privacy-core.js keyRequest; OYS-101, wallet 0.10.10). Its signature is the seed of the keys of the pool balance:
//    whoever has it can spend that balance. Only https://app.oys.bio may ask, only on the Testnet, only with the exact
//    fields for the pinned entrypoint (core/pins.js); the wallet signs its own object. Any other request that contains
//    its sentence, typed data or a text to sign, is refused, from the app as well.
import { hexToBytes, hashTypedData, getAddress } from 'viem/utils';
import { PINS } from './pins.js';
import { VAULT, NETWORKS, LIMITS, historyKeyText, checkOrder, typedData, orderHash, formatAmount, recipientProblem, amountProblem } from './private-tx-core.js';

export const PRIVATE_CHAIN = 69798;
export const PRIVATE_ORIGIN = 'https://app.oys.bio';
export const MAINNET = 69797; // the optional trial on the Mainnet: version 2 only, and its vault is a contract
const vaultOf = (chainId) => NETWORKS[chainId]?.vault ?? null;
export const isVault = (a) => String(a ?? '').toLowerCase() === vaultOf(PRIVATE_CHAIN); // the address without a key, on the Testnet
export const isMainnetVault = (a) => vaultOf(MAINNET) !== null && String(a ?? '').toLowerCase() === vaultOf(MAINNET);

const MAX_AHEAD = 900 + 60; // seconds; a minute for a clock that is off
const REFUSE_TEXT = `Only ${PRIVATE_ORIGIN} may ask for the text that opens the private OYS history. Nothing was signed.`;
const REFUSE_FORM = 'This is not the text OysBio Wallet knows for opening the private OYS history. Nothing was signed.';
const REFUSE_TEXT_V2 = `Only ${PRIVATE_ORIGIN} may ask for the text that opens the private OYS balance: its signature can spend that balance. Nothing was signed.`;
const REFUSE_FORM_V2 = 'This is not the text OysBio Wallet knows for opening the private OYS balance. Nothing was signed.';
const REFUSE_ADDRESS = `Only ${PRIVATE_ORIGIN} may register the private address of this account: payments to it would go to whoever made its keys. Nothing was signed.`;
const REFUSE_CLAIM = `Only ${PRIVATE_ORIGIN} may ask for the text that takes the version 1 balance of this account out of the private transactions. Nothing was signed.`;
const REFUSE_CLAIM_FORM = 'This is not the text OysBio Wallet knows for taking back a version 1 balance. Nothing was signed.';
const REFUSE_CLAIM_TO = 'OysBio Wallet signs this only for a withdrawal back to the same address. With another destination in it the version 1 balance could go to somebody else. Nothing was signed.';
const REFUSE_BALANCE = `Only ${PRIVATE_ORIGIN} may ask for the signature that unlocks the private balance of the privacy pools: it can spend that balance. Nothing was signed.`;
const REFUSE_BALANCE_FORM = 'This is not the request OysBio Wallet knows for unlocking the private balance of the privacy pools. Nothing was signed.';
const REFUSE_ORDER = 'This is not an order of the private book that OysBio Wallet can read. Nothing was signed.';

// letters of other scripts that look like Latin ones
const LOOKS = { а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ї: 'i', ј: 'j', ѕ: 's', һ: 'h', ԁ: 'd', ӏ: 'l', к: 'k', м: 'm', т: 't', в: 'b', н: 'h', г: 'r', п: 'n', ν: 'v', α: 'a', ο: 'o', ρ: 'p', υ: 'u', ι: 'i', τ: 't', κ: 'k', η: 'n', γ: 'y', ѵ: 'v', ı: 'i', ɡ: 'g', ɑ: 'a', ʏ: 'y', ո: 'n', հ: 'h', օ: 'o', ս: 'u', ѡ: 'w', ʜ: 'h', ʀ: 'r', ᴛ: 't', ꜱ: 's', ɪ: 'i', ᴘ: 'p', ᴇ: 'e', ɴ: 'n', ᴍ: 'm', ᴠ: 'v', ᴀ: 'a', ᴏ: 'o', ø: 'o', đ: 'd', ł: 'l' };
/** Letters and digits only, lower case, look-alikes as Latin: spacing, punctuation and hidden characters do not count. */
export const squash = (s) => String(s ?? '').normalize('NFKD').toLowerCase().replace(/[^\x00-\x7f]/g, (c) => LOOKS[c] || '').replace(/[^a-z0-9]/g, '');
const MARKS = ['openmyprivateoyshistory', 'thissignaturemakesthekeythatreadsit', 'oysbioprivatekey'];
const MARKS_V2 = ['openmyprivateoysbalance', 'thissignaturecanspendmyprivatebalance', 'oysbioshieldedkey'];
const MARK_CLAIM = 'movemybalanceofversion1to';
const markedClaim = (s) => squash(s).includes(MARK_CLAIM);
const MARKS_BALANCE = ['unlockmyprivatebalance', 'whoeverholdsthissignaturecanspendyourprivatebalance'];
const markedBalance = (s) => { const t = squash(s); return MARKS_BALANCE.some((m) => t.includes(m)); };
/** Does this text, or anything it plainly encodes, contain the sentence of the key request of the privacy pools? */
export const readsAsBalanceText = (text) => reads(text, markedBalance, 0);
const marked = (s) => { const t = squash(s); return MARKS.some((m) => t.includes(m)) || MARKS_V2.some((m) => t.includes(m)); };
const markedV2 = (s) => { const t = squash(s); return MARKS_V2.some((m) => t.includes(m)); };

// The text of version 2, word for word as the page asks for it (shielded-core.js keyText; a test compares the two).
// The URI is the page of the network; other networks have no text.
const SHIELDED_URI = { 69798: 'https://app.oys.bio/testnet/shielded', 69797: 'https://app.oys.bio/shielded' };
export const shieldedKeyText = (owner, chainId, number = 1) => [
  'app.oys.bio wants you to sign in with your Ethereum account:',
  getAddress(owner),
  '',
  'Open my private OYS balance. This signature can spend my private balance. Sign it only on app.oys.bio or in the OysBio Wallet.',
  '',
  `URI: ${SHIELDED_URI[chainId] ?? (() => { throw new Error('There are no private transactions on this network.'); })()}`,
  'Version: 1',
  `Chain ID: ${chainId}`,
  `Nonce: oysbioshieldedkey${number}`,
  'Issued At: 2026-12-15T00:00:00Z',
].join('\n');

// The text that takes the version 1 balance back, word for word (shielded-core.js claimText with CLAIM_OUT; a test compares the two).
export const claimBackText = (until) => `OysBio private transactions, version 2\nMove my balance of version 1 to: the same address, as a public withdrawal\nNetwork: ${PRIVATE_CHAIN}\nValid until: ${until}`;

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
function reads(text, test, depth) {
  const s = String(text ?? '');
  if (test(s)) return true;
  if (depth >= 4 || s.length > 20000) return false;
  const inner = [bytesOfHex(s), bytesOfBase64(s)].filter(Boolean).map(utf8);
  const plain = unescapeText(s);
  if (plain !== s) inner.push(plain);
  return inner.some((x) => reads(x, test, depth + 1));
}
/** Does this text, or anything it plainly encodes, contain the text of the history key or the key text of version 2? */
export const readsAsHistoryText = (text) => reads(text, marked, 0);
/** The same, for the key text of version 2 only (its signature can spend). */
export const readsAsShieldedText = (text) => reads(text, markedV2, 0);

/** The same, for the text that takes a balance of version 1. */
export const readsAsClaimText = (text) => reads(text, markedClaim, 0);

/**
 * A personal_sign request, as the bytes that would be signed (hex). Returns null when it has nothing to do with the
 * private keys, { refuse } when it must not be signed, { owner, number } when it is the exact history text asked by the
 * app, { owner, number, shielded: true } when it is the exact key text of version 2 asked by the app, { claim: true,
 * until } when it is the exact text that takes the version 1 balance of the signing account back to the same address.
 */
export function historyTextRequest(data, origin, now = Math.floor(Date.now() / 1000)) {
  let bytes;
  try { bytes = hexToBytes(data); } catch { return null; }
  const text = utf8(bytes);
  // the sentence of the key request of the privacy pools is signed only as its typed data: as a text, from no site
  if (!readsAsHistoryText(text) && readsAsBalanceText(text)) return { refuse: origin === PRIVATE_ORIGIN ? REFUSE_BALANCE_FORM : REFUSE_BALANCE };
  if (!readsAsHistoryText(text)) return readsAsClaimText(text) ? claimRequest(text, bytes, origin, now) : null;
  const v2 = readsAsShieldedText(text);
  if (origin !== PRIVATE_ORIGIN) return { refuse: v2 ? REFUSE_TEXT_V2 : REFUSE_TEXT };
  const m = /\n(0x[0-9a-fA-F]{40})\n[\s\S]*\nNonce: oysbio(private|shielded)key([1-9]\d{0,2})\n/.exec(text);
  if (m) {
    try {
      const shielded = m[2] === 'shielded', number = Number(m[3]);
      // version 2 has one text for each network; version 1 was on the Testnet only
      const chain = shielded && /\nChain ID: 69797\n/.test(text) && vaultOf(MAINNET) ? MAINNET : PRIVATE_CHAIN;
      const want = new TextEncoder().encode((shielded ? shieldedKeyText : historyKeyText)(m[1], chain, number));
      if (want.length === bytes.length && want.every((b, i) => b === bytes[i])) return { owner: m[1].toLowerCase(), number, ...(shielded ? { shielded: true, chainId: chain } : {}) };
    } catch { /* not an address: not the exact text */ }
  }
  return { refuse: v2 ? REFUSE_FORM_V2 : REFUSE_FORM };
}

function claimRequest(text, bytes, origin, now) {
  if (origin !== PRIVATE_ORIGIN) return { refuse: REFUSE_CLAIM };
  const until = Number((/\nValid until: (\d{10})$/.exec(text) || [])[1] ?? 0);
  const want = new TextEncoder().encode(claimBackText(until));
  if (!until || want.length !== bytes.length || !want.every((b, i) => b === bytes[i])) return { refuse: /\nMove my balance of version 1 to: (?!the same address, as a public withdrawal\n)/.test(text) ? REFUSE_CLAIM_TO : REFUSE_CLAIM_FORM };
  if (until > now + MAX_AHEAD) return { refuse: 'This text would stay valid for longer than 15 minutes: a site could keep it and use it later. Nothing was signed.' };
  return { claim: true, until };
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
 * not be signed, or what is signed, for the screen: { kind: 'one' | 'many' | 'withdraw' | 'key' | 'address' | 'balance', from, recipients,
 * count, total, fee, number, key, action, typed }. `typed` is the wallet's own object with the same hash: that one is
 * signed. recipients is null when the page sent a list of recipients only as its hash. An order that stays valid for
 * longer than the 15 minutes the service allows is refused: a page could keep its signature and use it on a later day.
 */
export function privateTyped(t, origin, now = Math.floor(Date.now() / 1000)) {
  const all = strings(t && { m: t.message, d: t.domain, p: t.primaryType, r: t.recipients });
  const flat = strings(Object.values((t && t.message) || {}).map((v) => (typeof v === 'object' ? '' : v))).join('');
  if (all.some((s) => readsAsHistoryText(s)) || marked(all.join('')) || marked(flat)) {
    const v2 = all.some((s) => readsAsShieldedText(s)) || markedV2(all.join('')) || markedV2(flat);
    return { refuse: origin === PRIVATE_ORIGIN ? (v2 ? REFUSE_FORM_V2 : REFUSE_FORM) : v2 ? REFUSE_TEXT_V2 : REFUSE_TEXT };
  }
  if (all.some((s) => readsAsClaimText(s)) || markedClaim(all.join('')) || markedClaim(flat)) return { refuse: origin === PRIVATE_ORIGIN ? REFUSE_CLAIM_FORM : REFUSE_CLAIM };
  if ((t && t.primaryType === 'PrivateBalance') || all.some((s) => readsAsBalanceText(s)) || markedBalance(all.join('')) || markedBalance(flat)) return balanceRequest(t, origin);
  const d = (t && t.domain) || {};
  if (!isVault(d.verifyingContract) && !isMainnetVault(d.verifyingContract) && squash(d.name) !== 'oysbioprivatetransactions') return null;
  const main = Number(d.chainId) === MAINNET;
  if (main && !vaultOf(MAINNET)) return { refuse: REFUSE_ORDER };
  const chain = main ? MAINNET : PRIVATE_CHAIN, vault = vaultOf(chain);
  // version 1 was never on the Mainnet: of its orders only the one that takes back what waits under an address exists there
  if (main && !['PrivateAddress', 'PrivateWithdrawal'].includes(t.primaryType)) return { refuse: REFUSE_ORDER };
  try {
    const m = t.message;
    const tail = { nonce: count(m.nonce), deadline: count(m.deadline), salt: lc(m.salt) };
    const { EIP712Domain, ...types } = t.types;
    const asked = hashTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: m });
    if (t.primaryType === 'PrivateAddress') {
      if (origin !== PRIVATE_ORIGIN) return { refuse: REFUSE_ADDRESS };
      const fields = { owner: lc(m.owner), payKey: lc(m.payKey), viewKey: lc(m.viewKey), fromKey: lc(m.fromKey), number: count(m.number), time: count(m.time) };
      const typed = registrationTyped(fields, chain);
      if (!typed) return { refuse: REFUSE_ORDER };
      const { EIP712Domain: own, ...mine } = typed.types;
      if (hashTypedData({ ...typed, types: mine }) !== asked) return { refuse: REFUSE_ORDER };
      return { kind: 'address', from: fields.owner, recipients: null, count: 0, total: null, fee: null, number: fields.number, action: typed.message.action, typed };
    }
    if (tail.deadline > now + MAX_AHEAD) return { refuse: 'This order would stay valid for longer than 15 minutes: a site could keep it and use it later. Nothing was signed.' };
    const is = (order) => { checkOrder(order); return orderHash(order, chain, vault) === asked; };
    if (t.primaryType === 'PrivateSend' || t.primaryType === 'PrivateWithdrawal') {
      const out = t.primaryType === 'PrivateWithdrawal';
      const order = { type: out ? 'withdraw' : 'one', from: lc(m.from), to: lc(m.to), amount: String(m.amount), ...(out ? { fee: String(m.fee) } : {}), ...tail };
      if (!is(order)) return { refuse: REFUSE_ORDER };
      if (main && order.to !== order.from) return { refuse: 'What waits in the private vault under this address goes back to the same address only. Nothing was signed.' };
      const typed = typedData(order, chain, vault);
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

/** The key request of the privacy pools, exactly as the page builds it (privacy-core.js keyRequest), or null without a pinned entrypoint. */
export function balanceTyped(chainId) {
  const entrypoint = PINS[chainId]?.privacy?.entrypoint;
  if (!entrypoint) return null;
  return {
    domain: { name: 'OysBio Private Transactions', version: '1', chainId: Number(chainId) },
    types: {
      EIP712Domain: fieldsOf([['name', 'string'], ['version', 'string'], ['chainId', 'uint256']]),
      PrivateBalance: fieldsOf([['action', 'string'], ['entrypoint', 'address'], ['warning', 'string']]),
    },
    primaryType: 'PrivateBalance',
    message: {
      action: 'Unlock my private balance',
      entrypoint: getAddress(entrypoint),
      warning: 'Sign this only on the official OysBio explorer. Whoever holds this signature can spend your private balance.',
    },
  };
}
// It names no account: any account of the wallet may sign it, for the page of the app (anyone: true).
function balanceRequest(t, origin) {
  if (origin !== PRIVATE_ORIGIN) return { refuse: REFUSE_BALANCE };
  try {
    if (t.primaryType !== 'PrivateBalance' || Number(t.domain.chainId) !== PRIVATE_CHAIN) return { refuse: REFUSE_BALANCE_FORM };
    const typed = balanceTyped(PRIVATE_CHAIN);
    if (!typed) return { refuse: REFUSE_BALANCE_FORM };
    const { EIP712Domain, ...types } = t.types;
    const asked = hashTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: t.message });
    const { EIP712Domain: own, ...mine } = typed.types;
    if (hashTypedData({ ...typed, types: mine }) !== asked) return { refuse: REFUSE_BALANCE_FORM };
    return { kind: 'balance', from: null, anyone: true, recipients: null, count: 0, total: null, fee: null, action: typed.message.action, typed };
  } catch { return { refuse: REFUSE_BALANCE_FORM }; }
}

// The registration of a private address of version 2, as the page builds it (shielded-core.js registrationData), or null.
const fieldsOf = (list) => list.map(([name, type]) => ({ name, type }));
const REGISTRATION = fieldsOf([['action', 'string'], ['owner', 'address'], ['payKey', 'bytes32'], ['viewKey', 'bytes32'], ['fromKey', 'bytes32'], ['number', 'uint32'], ['time', 'uint64']]);
const DOMAIN_FIELDS = fieldsOf([['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address']]);
function registrationTyped({ owner, payKey, viewKey, fromKey, number, time }, chainId) {
  const word = (h) => /^0x[0-9a-f]{64}$/.test(h);
  if (!/^0x[0-9a-f]{40}$/.test(owner) || ![payKey, viewKey, fromKey].every(word) || !(number >= 1 && number <= 0xffffffff) || !Number.isSafeInteger(time)) return null;
  return {
    types: { EIP712Domain: DOMAIN_FIELDS, PrivateAddress: REGISTRATION }, primaryType: 'PrivateAddress',
    domain: { name: 'OysBio Private Transactions', version: '2', chainId, verifyingContract: vaultOf(chainId) },
    message: { action: 'Let others pay this wallet privately. This pays nothing and opens nothing.', owner: getAddress(owner), payKey, viewKey, fromKey, number: String(number), time: String(time) },
  };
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
