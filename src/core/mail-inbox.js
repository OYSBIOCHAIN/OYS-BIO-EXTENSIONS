// OysBio Mail in the wallet: the rules of the Email tab that need no key. The background (mail-watch.js) reads the chain and
// opens what is for the account; this file only decodes, sorts, words and turns text safe. No network, no keys, no import but
// core/safe-html.js: the popup uses it too.
//   - Mail is read from the chain itself, as anybody can: the Sealed events of the OysBio Chat contract on OysBio Chain (69797),
//     where the
//     mail relay posts every message in parts of 8,192 bytes, and the public key records of the mailboxes. No server is told who
//     reads.
//   - Every event names the block of the one before it (`previous`), so a walk back from the newest jumps over blocks with
//     nothing in them.
//   - A message is only ever shown as plain text: mail HTML is turned into text here and never rendered, links are not clickable,
//     and no
//     remote picture is loaded.

import { strictText } from './safe-html.js';

export const MAIL_NET = 69797;
export const MAIL_CHAT = '0x577560e8de875c80d0cc69f85d147a380377fd68';
export const MAIL_RELAY = '0x82eb0a2e02f263d0c80ebd3053bd446ad17f42b1';
export const MAIL_NAMES = '0xa459cb73a9b8d8d8201b989647585eea740c9245';
// the public Ed25519 key that signs mail from outside OysBio
export const GATEWAY_E = '0x9843c0a8ae7684d184fd9435934a76fe702feb54f9a56f1a7bdf78c70e452e14';
// keccak256("Sealed(bytes32,bytes,uint64)"), lastSealed(), addressOf(string): checked against viem in test/mail-inbox.test.mjs
export const SEALED_TOPIC = '0xc9bc7169a36ddb34c1539b8096614085a61662e10c3d5111335e954d878ac8d3';
export const SEL_LAST_SEALED = '0xc3466dc3';
export const SEL_ADDRESS_OF = '0xccf1454a';
export const MAIL_START = 818000; // no mail before this block
export const SPAN = 5000; // blocks per eth_getLogs (the limit of rpc.oys.bio)
export const HORIZON = 864000; // about 30 days of blocks: how far back the first look reads
export const KEEP = 50; // messages kept per account, newest first
export const TEXT_MAX = 6000; // characters of text kept per message
export const HTML_MAX = 512 * 1024; // characters of HTML read at most
export const MAIL_SITE = 'https://email.oys.bio';
export const PART_HEX = 16384; // one part, 8,192 bytes
export const NAME_RE = /^[a-z0-9]{5,10}$/;
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const TX_RE = /^0x[0-9a-f]{64}$/;

// ---- the events ----
const num = (v) => {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{1,16}$/.test(v)) return null;
  const n = parseInt(v, 16);
  return Number.isSafeInteger(n) ? n : null;
};
/**
 * One log of eth_getLogs -> { block, index, tx, key, previous, data (hex, no 0x, lower case) } or null when it is not a Sealed event of the
 * contract or is malformed. The event data is ABI (bytes data, uint64 previous): offset 0x40, previous, length, the bytes. Never throws.
 */
export function decodeSealed(log) {
  try {
    if (!log || typeof log !== 'object' || log.removed === true) return null;
    if (String(log.address || '').toLowerCase() !== MAIL_CHAT) return null;
    const t = log.topics;
    if (!Array.isArray(t) || t.length !== 2 || String(t[0]).toLowerCase() !== SEALED_TOPIC) return null;
    const d = String(log.data || '');
    if (!/^0x[0-9a-fA-F]*$/.test(d) || d.length % 2) return null;
    const h = d.slice(2).toLowerCase();
    if (h.length < 192 || BigInt('0x' + h.slice(0, 64)) !== 64n) return null;
    const prev = BigInt('0x' + h.slice(64, 128)), len = BigInt('0x' + h.slice(128, 192));
    if (prev > BigInt(Number.MAX_SAFE_INTEGER) || len < 1n || len > 8192n) return null;
    const n = Number(len);
    if (h.length !== 192 + 64 * Math.ceil(n / 32)) return null;
    const block = num(log.blockNumber), index = num(log.logIndex), tx = String(log.transactionHash || '').toLowerCase();
    if (block === null || index === null || !TX_RE.test(tx)) return null;
    return { block, index, tx, key: `${tx}:${index}`, previous: Number(prev), data: h.slice(192, 192 + 2 * n) };
  } catch {
    return null;
  }
}
// what a part is, from its first byte: a key record (0xA0), the first part of a message (0xA1), a later part (0xA2), or something else
export const partKind = (rec) => (rec && rec.data.length === PART_HEX ? { a0: 'key', a1: 'head', a2: 'part' }[rec.data.slice(0, 2)] || null : null);

// newest first, the same order the walk reads them
export const newestFirst = (recs) => [...recs].sort((a, b) => b.block - a.block || b.index - a.index);

/**
 * One window of the walk back, [from, to]: the records it holds and where the walk goes next.
 *   - `to` is the block of a known event (the newest, or the `previous` of an event already read); the window should hold it.
 *   - The events inside must chain: each one's `previous` is the block of the one before it.
 *   - next: the oldest one's `previous` when all of that holds (a jump over the empty blocks below), else from - 1 (the next window right
 *     below: slower, never skips a block). top: whether the window held an event at `to`.
 */
export function walkStep(recs, { from, to }) {
  const list = newestFirst(recs.filter((r) => r.block >= from && r.block <= to));
  const top = list.length > 0 && list[0].block === to;
  let chained = top;
  for (let i = 0; chained && i + 1 < list.length; i++) if (list[i].previous !== list[i + 1].block) chained = false;
  const oldest = list[list.length - 1];
  const next = chained && oldest.previous < from ? oldest.previous : from - 1;
  return { list, top, chained, next: Math.max(0, next) };
}
// the window below `cursor` that the walk reads next, never under `floor`
export const windowOf = (cursor, floor, span = SPAN) => ({ from: Math.max(floor, cursor - span + 1), to: cursor });

/**
 * The parts of one message: part 0 (`head`) and the parts 1..P-1 that follow it in the same transaction (a relay posts them in a row),
 * found by their index byte and their link to part 0, which linked(part0Hex, partHex, i) checks (mail-crypto continuationOk).
 * -> hex strings, part 0 first, or null when one is missing.
 */
export function partsOf(head, sameTx, P, linked) {
  const out = [head.data];
  const later = sameTx.filter((r) => r.index > head.index && r.data.length === PART_HEX).sort((a, b) => a.index - b.index);
  for (let i = 1; i < P; i++) {
    const want = 'a2' + i.toString(16).padStart(2, '0');
    const p = later.find((r) => r.data.startsWith(want) && linked(head.data, r.data, i));
    if (!p) return null;
    out.push(p.data);
  }
  return out;
}

// ---- turning text safe ----
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '\u200c', zwj: '\u200d',
  copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  bull: '•', middot: '·', euro: '€', pound: '£', yen: '¥', cent: '¢', laquo: '«', raquo: '»', times: '×', divide: '÷', deg: '°', plusmn: '±',
  para: '¶', sect: '§', larr: '←', rarr: '→', uarr: '↑', darr: '↓', iexcl: '¡', iquest: '¿', frac12: '½', frac14: '¼', frac34: '¾',
};
const fromCode = (n) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '\ufffd');
/** HTML character references, decoded in one pass (so "&amp;lt;" stays "&lt;"). Unknown names are left as they are. */
export const decodeEntities = (s) => String(s).replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});?/g, (all, e) => {
  if (e[0] === '#') return fromCode(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  const v = NAMED[e.toLowerCase()];
  return v === undefined ? all : v;
});

// control characters (but line breaks and tabs), the marks that turn a line around or hide text, the byte-order mark
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
/**
 * Text as the wallet shows it: no control or direction characters, spaces collapsed inside lines, at most one empty line in a row, at most
 * `max` characters. -> { text, more } (more: something was cut).
 */
export function cleanText(input, max = TEXT_MAX) {
  const lines = String(input ?? '').replace(/\r\n?/g, '\n').replace(UNSAFE, '').replace(/\t/g, ' ').split('\n').map((l) => l.replace(/[ \u00a0]+/g, ' ').trim());
  const out = [];
  for (const l of lines) if (l || (out.length && out[out.length - 1])) out.push(l);
  while (out.length && !out[out.length - 1]) out.pop();
  const text = out.join('\n');
  return text.length > max ? { text: text.slice(0, max).replace(/(?<!\s)\s+\S*$/, '') + '…', more: true } : { text, more: false };
}
// one line (a name or a subject): no line breaks, short
export const oneLine = (s, max = 160) => { const t = cleanText(String(s ?? '').replace(/\n/g, ' '), max).text; return t.replace(/\n/g, ' '); };

const SAFE_LINK = /^(https?:\/\/|mailto:)[^\s<>"']{1,300}$/i;
// what is never text: these elements go with all they hold, and one left open drops the rest of the document
const NEVER_TEXT = /<(script|style|head|title|template|noscript|svg|math|iframe|frameset|frame|object|embed|applet|audio|video|canvas|textarea|select|button|map)\b[\s\S]*?(?:<\/\1\s*>|$)/gi;
const BLOCKS = new Set(['p', 'div', 'tr', 'table', 'tbody', 'thead', 'tfoot', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'section', 'article', 'header', 'footer', 'address', 'center', 'form', 'fieldset', 'figure', 'figcaption', 'main', 'nav', 'aside', 'caption']);
const attrOf = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>\`]+))`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
};
/**
 * Mail HTML -> plain text, never rendered. Comments and what is never text (script, style, head, svg, frames, objects, form lists) go
 * with all they hold; blocks and line breaks become new lines, list items bullets, a link "label [target]" (http, https and mailto only),
 * a picture its alt text; every other tag is dropped and character references are decoded once. One pass over the tags, no step that
 * reads the rest of the document again for every tag. -> { text, more }.
 */
export function htmlToText(html, max = TEXT_MAX) {
  let s = String(html ?? '');
  if (s.length > HTML_MAX) s = s.slice(0, HTML_MAX);
  s = s.replace(/<!--[\s\S]*?(?:-->|$)/g, ' ').replace(/<!\[CDATA\[[\s\S]*?(?:\]\]>|$)/g, ' ').replace(/<[!?][^<>]*>/g, ' ').replace(NEVER_TEXT, ' ');
  let link = null; // the link that is open: its target and where its label starts
  // the name of a tag is taken whole or not at all ((?!...)): a long one that never ends is read once, not once per letter
  s = s.replace(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)(?![a-zA-Z0-9])([^<>]*)>/g, (all, close, tag, attrs, at) => {
    const t = tag.toLowerCase();
    if (t === 'a') {
      if (!close) {
        const raw = decodeEntities(attrOf(attrs, 'href')).trim();
        link = { target: SAFE_LINK.test(raw) ? raw.replace(/^mailto:/i, '') : '', from: at + all.length };
        return '';
      }
      const l = link;
      link = null;
      if (!l || !l.target) return '';
      const seen = decodeEntities(s.slice(l.from, at).replace(/<[^<>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
      // the target is decoded already: its "&" is written back so the one decoding of the whole text below leaves it as it is
      return seen === l.target ? '' : ` [${l.target.replace(/&/g, '&amp;')}]`;
    }
    if (t === 'img') { const alt = attrOf(attrs, 'alt').trim(); return alt ? ` [${alt}] ` : ' '; }
    if (t === 'br') return '\n';
    if (t === 'hr') return '\n\n';
    if (t === 'li' && !close) return '\n• ';
    if ((t === 'td' || t === 'th') && close) return ' ';
    return BLOCKS.has(t) ? '\n' : '';
  });
  return cleanText(decodeEntities(s), max);
}
// the body of a message: its text part, else its HTML made text; a body kept with OysBio Mail (a blob) is only named
export function bodyOf(content) {
  const txt = String((content && content.txt) || '');
  if (txt.trim()) return { ...cleanText(txt), from: 'text' };
  if (content && content.h && String(content.h).trim()) return { ...htmlToText(content.h), from: 'html' };
  if (content && (content.tb || content.hb)) return { text: '', more: true, from: 'stored' };
  return { text: '', more: false, from: 'empty' };
}
/** Plain text as HTML for a pre-wrap block: every character that means something in HTML escaped, nothing a link or a tag. */
export const textHtml = (text) => strictText(text);

// ---- words ----
export const sizeWords = (n) => {
  const b = Number(n) || 0;
  if (b < 1024) return `${b} byte${b === 1 ? '' : 's'}`;
  if (b < 1024 * 1024) return `${Math.round(b / 102.4) / 10} KB`;
  return `${Math.round(b / 104857.6) / 10} MB`;
};
const shortAddr = (a) => (ADDR_RE.test(String(a || '')) ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
// the local part of an @oys.bio address that could be an OysBio Name, else ''
export const oysLocal = (m) => { const x = /^([a-z0-9]{5,10})@oys\.bio$/.exec(String(m || '').trim().toLowerCase()); return x ? x[1] : ''; };
// text with width and compatibility forms folded ("＠", "ｏｙｓ.ｂｉｏ" read as "@", "oys.bio"), lower case
const folded = (s) => String(s ?? '').normalize('NFKC').toLowerCase();
// a display name that holds an address or names OysBio; an address of oys.bio
const readsAsAddress = (s) => { const t = folded(s); return t.includes('@') || t.replace(/[^a-z0-9]/g, '').includes('oysbio'); };
const namesOysBio = (address) => /@oys\.bio$/.test(folded(address));
/**
 * Who a kept message is from, in words: { name, address, marks: [{ text, tone }] }. Outside mail shows its own claim of a name with the
 * address it came from and the mark "From outside OysBio" (a claim that reads as an address or names OysBio comes second, after the
 * address); wallet mail shows the @oys.bio name only when OysBio Names confirms it and the sender's own mail key signed the message
 * (sig 'wallet').
 */
export function senderOf(m) {
  if (m.out) {
    const name = oneLine(m.fn || '', 80), address = oneLine(m.fm || '', 120);
    const marks = [{ text: 'From outside OysBio', tone: 'out' }];
    if (m.auth && m.auth.dmarc === 'fail') marks.push({ text: 'Failed the sender check', tone: 'bad' });
    // an @oys.bio From line from outside is real only when the domain's own check (DMARC) passed at the gateway
    if (namesOysBio(address) && !(m.auth && m.auth.dmarc === 'pass')) marks.push({ text: 'Claims an @oys.bio address', tone: 'bad' });
    // the display name of outside mail is free text its sender types: one that reads as an address or names OysBio
    // ("kirana21@oys.bio", "OysBio Support") is only a claim, so the list row and the message show the real address first and the
    // claim second, the way an unconfirmed name of wallet mail is shown
    if (name && name.toLowerCase() !== address.toLowerCase() && readsAsAddress(name)) {
      marks.push({ text: 'Name not confirmed', tone: 'warn' });
      return { name: address || 'Unknown sender', address: `Says ${name}`, marks };
    }
    return { name: name || address || 'Unknown sender', address: name ? address : '', marks };
  }
  const local = oysLocal(m.fm), marks = [];
  if (m.sig === 'unverified') marks.push({ text: 'Sender not verified', tone: 'warn' });
  else if (m.sig === 'pending') marks.push({ text: 'Checking the sender', tone: 'quiet' });
  // the relay posts sealed copies that any mailbox built, so the address and the name inside one are only a claim until the mail
  // key of that address checks out: before that the list and the message show the address, never the name
  if (m.nm && local && m.sig === 'wallet') return { name: `${local}@oys.bio`, address: shortAddr(m.fa), marks };
  if (!m.nm || !local) marks.unshift({ text: 'Name not confirmed', tone: 'warn' });
  return { name: shortAddr(m.fa) || 'Unknown sender', address: local ? `Says ${local}@oys.bio` : '', marks };
}
// Whom a letter names as its receivers. The sender signs the letter, not the mailbox it is locked for: whoever got it can pass the
// same signed letter on. So the message says whom it was written to, and when the own mailbox is not among them (a blind copy looks
// the same). Kept per message: to, the first ones; tn, how many; ol, every OysBio Mail name among them.
const TO_SHOWN = 3;
export const mailNameOf = (x) => { const m = /<([^<>]{1,320})>$/.exec(String(x || '').trim()), [l, ...d] = (m ? m[1] : String(x || '')).trim().toLowerCase().split('@'); return oysLocal(`${l.split('+')[0]}@${d.join('@')}`); };
export function receiversKept(content) {
  const all = [...(content.t || []), ...(content.c || [])];
  return { to: all.slice(0, TO_SHOWN).map((x) => oneLine(x, 80)), tn: all.length, ol: [...new Set(all.map(mailNameOf).filter(Boolean))] };
}
/** -> { line, away }: "Written to ..." ('' for a message kept before 0.10.27), and whether the own mailbox (its name) is not named. */
export function receiversOf(m, box) {
  if (!m || !Array.isArray(m.to)) return { line: '', away: false };
  const more = m.tn - m.to.length;
  return { line: m.to.length ? `Written to ${m.to.join(', ')}${more > 0 ? ` and ${more} more` : ''}` : 'Names no receiver', away: !!box && !(m.ol || []).includes(box) };
}
// the sender checks of outside mail, in words (results the gateway saw: pass, fail, softfail, none, unknown)
export const authWords = (a) => (a ? ['spf', 'dkim', 'dmarc'].map((k) => `${k.toUpperCase()} ${/^[a-z]{1,20}$/.test(String(a[k] || '')) ? a[k] : 'unknown'}`).join(' · ') : '');

/**
 * The entries for the notifications list: one per new message, never on the first look at an account, never for the account's own mail.
 * They name neither the sender nor the subject; idOf(chainId, kind, key) makes the id.
 */
export function mailItems(found, { first, me, box, idOf }) {
  if (first) return [];
  const mine = String(me || '').toLowerCase(), b = NAME_RE.test(String(box || '')) ? box : null;
  return found.filter((m) => m && m.fa !== mine).map((m) => ({ id: idOf(MAIL_NET, 'mail', m.k), kind: 'mail', chainId: MAIL_NET, account: mine, box: b, block: m.b }));
}

// the tab's counts and state, for the popup
export const unreadMail = (list) => (Array.isArray(list) ? list.filter((m) => !m.read).length : 0);
