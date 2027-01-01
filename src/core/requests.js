// What a site asks for, read by the wallet itself before anything is shown or signed. No network and no browser here: the same
// request always gives the same words.
import { parseAbi, decodeFunctionData, getAddress, hashTypedData, isHex, maxUint160, maxUint256 } from 'viem';

// ---- one change of the waiting list at a time ----
export function makeLine() {
  let last = Promise.resolve();
  return (fn) => { const run = last.then(fn); last = run.catch(() => {}); return run; };
}

// ---- characters that hide or turn text ----
// Every character Unicode marks as "not shown", the line and paragraph separators and the empty Braille pattern. What
// belongs to an emoji (its picture form, joined pictures) stays as it is.
const HIDING = /[\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/u;
const PICTURE = /\p{Extended_Pictographic}|\p{Emoji_Modifier}/u;
export function showHidden(text) {
  const cs = [...String(text)];
  let hidden = false;
  const out = cs.map((c, i) => {
    if (!HIDING.test(c)) return c;
    const before = cs[i - 1] || '';
    if (c === '\uFE0F' && (PICTURE.test(before) || (/[0-9#*]/.test(before) && cs[i + 1] === '\u20E3'))) return c;
    if (c === '\u200D' && (before === '\uFE0F' || PICTURE.test(before)) && PICTURE.test(cs[i + 1] || '')) return c;
    hidden = true;
    return `[U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}]`;
  });
  return { text: out.join(''), hidden };
}

// a name or symbol that a contract gives: short, and a character that hides or turns text is written out as [U+202E]
export const nameText = (v, max) => showHidden(String(v ?? '').slice(0, max)).text;

// ---- sign-in texts (EIP-4361) ----
// The text names the site it opens. A text for another site than the one that asks is how a sign-in is stolen: for the
// sites of OysBio it is refused, for others the user is told.
const SIGN_IN = /(?:^|\s)(?:[a-z][a-z0-9+.-]*:\/\/)?([^\s/@]+) wants you to sign in with your /i;
const ours = (h) => h === 'oys.bio' || h.endsWith('.oys.bio');
export function signInProblem(text, origin) {
  const m = SIGN_IN.exec(String(text || ''));
  if (!m) return null;
  const here = new URL(origin);
  const named = m[1].toLowerCase();
  if (named === here.host || (named === here.hostname && !here.port)) return null;
  const host = named.replace(/:\d+$/, '');
  if (ours(host)) return { refuse: `This text signs in to ${host}, but ${here.host} asked for it. Nothing was signed.` };
  return { named: named.slice(0, 80), asks: here.host };
}

// ---- typed data (EIP-712) ----
export const MAX_TYPED = 200000;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);

// What hashing this data costs, before it is hashed. A field named twice would be read twice at every level, so a page of text could
// ask for more work than a computer can do; a field the message does not hold would be signed without being shown. Every struct is
// hashed with the description of its types, so their number times that length is bounded too.
const MAX_DEPTH = 64; // the deepest known use, a tree of Seaport orders, needs about 30
const MAX_HASHED = 16000000;
// call data and bytes values: 0x and two hex digits per byte
export const wholeBytes = (v) => isHex(v) && v.length % 2 === 0;
const BYTES = /^bytes\d{0,2}$/;
const misfit = (why) => new Error(`The typed data does not fit its own types: ${why}`);
function checkWork(types, parts) {
  for (const [k, list] of Object.entries(types)) {
    const names = new Set(list.map((f) => f.name));
    if (names.size !== list.length) throw misfit(`${k.slice(0, 40)} names a field twice.`);
  }
  const words = JSON.stringify(types).length;
  let left = MAX_HASHED;
  const walk = (type, v, depth) => {
    if (depth > MAX_DEPTH) throw misfit('it is nested too deeply.');
    if (own(types, type)) {
      left -= words;
      if (left < 0) throw misfit('it holds too many entries to check.');
      for (const f of types[type]) {
        if (!plain(v) || !own(v, f.name)) throw misfit(`"${f.name.slice(0, 40)}" is missing.`);
        walk(f.type, v[f.name], depth + 1);
      }
      return;
    }
    const arr = /^(.*)\[\d*\]$/.exec(type);
    if (arr && Array.isArray(v)) for (const x of v) walk(arr[1], x, depth + 1);
    // bytes are whole bytes: half a byte would be filled up when it is hashed, and the value signed would not be the one shown
    if (BYTES.test(type) && typeof v === 'string' && /^0x/i.test(v) && !wholeBytes(v)) throw misfit(`a value of the type ${type} is not whole bytes (an odd number of hex digits, or other characters).`);
  };
  for (const [type, v] of parts) if (own(types, type)) walk(type, v, 0);
  // a domain that the site does not describe is hashed with its salt all the same
  if (!own(types, 'EIP712Domain') && parts[0][1].salt != null) walk('bytes32', parts[0][1].salt, 0);
}

// only what the types name is part of the signature: the rest is left out of the screen, and said
function signedPart(types, type, v, left, path) {
  const arr = /^(.*)\[\d*\]$/.exec(type);
  if (arr) return Array.isArray(v) ? v.map((x, i) => signedPart(types, arr[1], x, left, `${path}[${i}]`)) : v;
  if (!own(types, type) || !plain(v)) return v;
  const names = new Set(types[type].map((f) => f.name));
  for (const k of Object.keys(v)) if (!names.has(k)) left.push(path ? `${path}.${k}` : k);
  return Object.fromEntries(types[type].map((f) => [f.name, signedPart(types, f.type, v[f.name], left, path ? `${path}.${f.name}` : f.name)]));
}

/**
 * Typed data as it will be signed: { typed, shown, left, hidden }. `typed` goes to the signature, `shown` is what the
 * screen may show. Throws a sentence for the site when the data cannot be signed as it stands.
 */
export function readTyped(raw) {
  if (typeof raw === 'string' ? raw.length > MAX_TYPED : JSON.stringify(raw ?? null).length > MAX_TYPED) throw new Error('The typed data is too long.');
  let t;
  try { t = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { throw new Error('The typed data is not valid JSON.'); }
  if (!plain(t) || !plain(t.types) || typeof t.primaryType !== 'string' || !plain(t.message) || !plain(t.domain)) throw new Error('The typed data is incomplete.');
  for (const [k, list] of Object.entries(t.types)) {
    if (!Array.isArray(list) || list.some((f) => !plain(f) || typeof f.name !== 'string' || typeof f.type !== 'string')) throw new Error(`The type ${String(k).slice(0, 40)} cannot be read.`);
  }
  if (!own(t.types, t.primaryType) || t.primaryType === 'EIP712Domain') throw new Error('The typed data names a type it does not describe.');
  const domain = { ...t.domain };
  if (domain.chainId != null) {
    // ethers sends the number as text; as text it would be left out of the signature
    const id = Number(domain.chainId);
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error('The chain of the typed data cannot be read.');
    domain.chainId = id;
  } else delete domain.chainId;
  // the site's own list of domain fields is part of the standard: signed as it is, and nothing else is shown
  if (own(t.types, 'EIP712Domain')) {
    const names = t.types.EIP712Domain.map((f) => f.name);
    const missing = names.find((k) => domain[k] == null);
    if (missing) throw new Error(`The typed data lists "${String(missing).slice(0, 40)}" in its domain but does not give it.`);
    for (const k of Object.keys(domain)) if (!names.includes(k)) delete domain[k];
  }
  checkWork(t.types, [['EIP712Domain', domain], [t.primaryType, t.message]]);
  const typed = { ...t, domain }; // what else the site sent beside it (the list of recipients of a private send) is kept; it is never signed
  try { hashTypedData(typed); } catch (e) { throw new Error(`The typed data does not fit its own types: ${String((e && e.shortMessage) || (e && e.message) || 'unreadable').slice(0, 140)}`); }
  const left = [];
  const shown = signedPart(t.types, t.primaryType, t.message, left, '');
  let hidden = false;
  const mark = (v) => {
    if (typeof v === 'string') { const r = showHidden(v); hidden ||= r.hidden; return r.text; }
    if (Array.isArray(v)) return v.map(mark);
    return plain(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [mark(k), mark(x)])) : v;
  };
  return { typed, shown: mark(shown), name: domain.name == null ? null : mark(String(domain.name)), left: left.slice(0, 20), hidden };
}

// ---- calls ----
// Read from the data alone, so the words are there before any RPC answers and whatever an RPC says.
const CALLS = parseAbi([
  'function transfer(address to, uint256 amount)',
  'function transferFrom(address from, address to, uint256 amount)',
  'function approve(address spender, uint256 amount)',
  'function increaseAllowance(address spender, uint256 amount)',
  'function setApprovalForAll(address operator, bool approved)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, uint256 amount, bytes data)',
  'function safeBatchTransferFrom(address from, address to, uint256[] ids, uint256[] amounts, bytes data)',
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
  'function permit(address owner, address spender, uint256 value, uint256 deadline, uint8 v, bytes32 r, bytes32 s)',
]);
export const UNLIMITED = maxUint256 / 2n;
export function describeLocal(tx) {
  if (!tx || !tx.to || !tx.data || tx.data.length < 10) return null;
  let d;
  try { d = decodeFunctionData({ abi: CALLS, data: String(tx.data).toLowerCase() }); } catch { return null; }
  const a = d.args;
  const contract = getAddress(tx.to);
  const allow = (token, spender, amount, more = {}) => ({ action: 'approve', tokenAddress: getAddress(token), spender, amount: amount.toString(), unlimited: amount >= UNLIMITED, ...more });
  switch (d.functionName) {
    case 'transfer': return { action: 'transfer', tokenAddress: contract, to: a[0], amount: a[1].toString() };
    case 'transferFrom': return { action: 'transfer', tokenAddress: contract, from: a[0], to: a[1], amount: a[2].toString() };
    case 'increaseAllowance': return allow(contract, a[0], a[1], { more: true });
    case 'setApprovalForAll': return { action: 'approveAll', operator: a[0], approved: a[1], contract };
    case 'approve': return a.length === 4 ? { ...allow(a[0], a[1], a[2], { permit2: true, until: Number(a[3]) }), unlimited: a[2] >= maxUint160 / 2n } : allow(contract, a[0], a[1]);
    case 'permit': return allow(contract, a[1], a[2], { owner: a[0] });
    case 'safeTransferFrom': return { action: 'nft', contract, from: a[0], to: a[1], ids: [a[2].toString()], amounts: a.length === 5 ? [a[3].toString()] : ['1'], count: 1 };
    case 'safeBatchTransferFrom': return { action: 'nft', contract, from: a[0], to: a[1], ids: a[2].slice(0, 20).map(String), amounts: a[3].slice(0, 20).map(String), count: a[2].length };
    default: return null;
  }
}
