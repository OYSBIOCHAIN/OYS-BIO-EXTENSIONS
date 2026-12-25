// Reference copy of the OysBio Mail server copy of mail-crypto.mjs for the wallet tests (test/mail-inbox.test.mjs): it seals the test
// messages the wallet reads, and src/core/mail-crypto.js is compared with it function by function. The one change is the fflate
// import (below). When the mail server sources sit next to the wallet, the test also compares this copy with that file.
// OysBio wallet mail: mail keys, sealed messages, key records and blobs (contract: the wallet mail design 2, 3, 4.1).
//
// File: the OysBio Mail server copy of mail-crypto.mjs. It lives under server/ on purpose: its bare imports (@noble/*, fflate)
// resolve by walking up from this folder, so they find the server node_modules both in Node and in esbuild.
//   from server/wallet/*.mjs:  import { ... } from '../shared/mail-crypto.mjs';
//   from test/*.test.mjs:      import { ... } from '../server/shared/mail-crypto.mjs';
//   browser: bundle public-user code that imports this file with esbuild (resolution from the server node_modules).
// Pure: no I/O, no node: imports, no Buffer (Uint8Array only; a Buffer passed in works because it is a Uint8Array).
//
// Keys. A wallet signs mailKeyText(address) once (personal_sign); the canonical signature is the only seed:
//   okm = HKDF-SHA256(sig65, salt "oysbio-mail", info "keys v1", 128): X25519 secret | Ed25519 secret | ML-KEM-768 seed
//   bundle (public, 1,249 bytes) = 0x01 | X25519 public 32 | Ed25519 public 32 | ML-KEM-768 public 1184
// Messages. Every part is 8,192 bytes. Part 0 holds the head, two slots (each owner unwraps the message key with X25519 +
// ML-KEM-768) and chunk 0; parts 1..P-1 hold the next chunks, bound to part 0 by a link and by the associated data.
// The plain stream is u32 L | packed | random fill, packed = signer kind | Ed25519 signature | deflateRaw(json).
// Finding mail (like OysBio Chat): headOf(part0) reads the public head, matchHead(keys, head) checks the 2-byte view tags
// with one X25519 (no ML-KEM), and openMail(parts, keys, slot) opens a match (null when the tag matched by chance).
import { x25519, ed25519 } from '@noble/curves/ed25519';
import { secp256k1 } from '@noble/curves/secp256k1';
import { ml_kem768 } from '@noble/post-quantum/ml-kem';
import { hkdf } from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha2';
import { keccak_256 } from '@noble/hashes/sha3';
import { xchacha20poly1305, chacha20poly1305 } from '@noble/ciphers/chacha';
import { randomBytes, concatBytes, bytesToHex, hexToBytes } from '@noble/hashes/utils';
// test copy only: fflate (not a wallet dependency) by node:zlib, with the same calls (deflateSync, new Inflate(ondata).push(chunk, final))
import { deflateRawSync, inflateRawSync } from 'node:zlib';
const deflateSync = (data, o = {}) => new Uint8Array(deflateRawSync(data, { level: o.level ?? 6 }));
class Inflate {
  constructor(ondata) { this.ondata = ondata; this.got = []; }
  push(chunk, final = false) { this.got.push(chunk); if (final) this.ondata(new Uint8Array(inflateRawSync(concatBytes(...this.got))), true); }
}

// ---- constants (spec 3) ----
export const VERSION = 1;
export const PART = 8192;
export const SLOT = 2 + 1088 + 48; // 1138: view tag | ML-KEM-768 ciphertext | wrapped message key
export const HEAD = 1 + 1 + 1 + 32 + 24; // 59: 0xA1 | slots | P | EPH | nonce
export const TAG = 16; // Poly1305 tag
export const KEY_BYTES = 1 + 32 + 32 + 1184; // 1249
export const MAX_PARTS = 8;
export const SLOTS = 2;
export const AAD0 = HEAD + SLOTS * SLOT; // 2335: head and both slots, the associated data of every part
export const LINK = 16;
export const HEAD_SCAN = HEAD + SLOT + 2; // 1199: the start of part 0 that holds the head and both view tags (headOf / matchHead)
export const CAP0 = PART - AAD0 - TAG; // 5841 plain bytes in part 0
export const CAPN = PART - 2 - LINK - TAG; // 8158 plain bytes in part i
export const MAX_JSON = 2 * 1024 * 1024; // the content JSON, uncompressed (a bound for openMail against deflate bombs)
export const MAX_BLOB = 10 * 1024 * 1024; // plain bytes per blob
export const BLOB_OVERHEAD = 1 + 24 + TAG; // 41: stored size = plain size + 41
export const MAX_SUBJECT = 300;
export const MAX_ADDRESS = 320;
export const MAX_RECIPIENTS = 50; // t + c
export const MAX_ATTACHMENTS = 20;
export const MAIL_CHAIN_ID = 69797;
export const PART_SIZES = Object.freeze([1, 2, 4, 8]);
/** Plain bytes that P parts carry: 5841 + (P - 1) * 8158. */
export const capacity = (p) => CAP0 + (p - 1) * CAPN;

const T_KEYREC = 0xa0;
const T_PART0 = 0xa1;
const T_PARTN = 0xa2;
const T_BLOB = 0xb1;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });
const utf8 = (s) => enc.encode(s);
const L_VIEW = utf8('oysbio-mail-v1 view');
const L_WRAP = utf8('oysbio-mail-v1 wrap');
const L_MSG = utf8('oysbio-mail-v1 message');
const L_PART = (i) => utf8('oysbio-mail-v1 part ' + i);
const KEY_SALT = utf8('oysbio-mail');
const KEY_INFO = utf8('keys v1');
const BLOB_AAD = Uint8Array.of(T_BLOB);
const ZERO12 = new Uint8Array(12);
const VALID_P = new Set(PART_SIZES);
const ADDR_RE = /^0x[0-9a-fA-F]{40}$/;
const NAME_RE = /^[a-z0-9]{5,10}$/;
const HEX32_RE = /^[0-9a-f]{32}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const CTRL_RE = /[\u0000-\u001f\u007f]/;
const WS_CTRL_RE = /[\s\u0000-\u001f\u007f]/;
const AUTH_RE = /^[a-z]{1,20}$/;
const MAX_UNIX = 253402300799; // 9999-12-31T23:59:59Z

// ---- bytes and hex ----
export const toHex = (b) => '0x' + bytesToHex(b);
export const fromHex = (hex) => {
  if (typeof hex !== 'string') throw new Error('fromHex: a hex string is expected.');
  const s = hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  if (s.length % 2 || !/^[0-9a-fA-F]*$/.test(s)) throw new Error('fromHex: not hex.');
  return hexToBytes(s);
};
// bytes or hex -> a plain Uint8Array (a Buffer becomes a Uint8Array view of the same memory, no copy)
function bytes(input, what = 'value') {
  if (typeof input === 'string') return fromHex(input);
  if (input instanceof Uint8Array) {
    return input.constructor === Uint8Array ? input : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new Error(`${what}: bytes or hex expected.`);
}
// getRandomValues gives at most 65,536 bytes per call
function rand(n) {
  const out = new Uint8Array(n);
  for (let o = 0; o < n; o += 65536) out.set(randomBytes(Math.min(65536, n - o)), o);
  return out;
}
const equalBytes = (a, b) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
};
const bigOf = (b) => BigInt('0x' + (bytesToHex(b) || '0'));
const be32 = (n) => hexToBytes(n.toString(16).padStart(64, '0'));
function addr(a, where) {
  if (typeof a !== 'string' || !ADDR_RE.test(a)) throw new Error(`${where}: an address 0x + 40 hex is expected.`);
  return a.toLowerCase();
}
function isoSeconds(unix, where) {
  if (!Number.isSafeInteger(unix) || unix < 0 || unix > MAX_UNIX) throw new Error(`${where}: issued must be unix seconds.`);
  return new Date(unix * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
function oneLine(v, where, max = 200) {
  if (typeof v !== 'string' || !v.length || v.length > max || WS_CTRL_RE.test(v)) {
    throw new Error(`${where}: 1 to ${max} characters without spaces or line breaks.`);
  }
  return v;
}

/** A random message or blob id: 32 hex characters (16 random bytes), no 0x. */
export const randomId = () => bytesToHex(rand(16));

// ---- texts a wallet signs ----
/** The fixed text a wallet signs (personal_sign) to open its mail keys. */
export function mailKeyText(address) {
  const a = addr(address, 'mailKeyText');
  return [
    'OysBio Mail key',
    '',
    'Sign this text to open your mailbox on this device. It costs nothing and sends no transaction.',
    'Sign it only on email.oys.bio: a site that has this signature can read your mail.',
    '',
    `Address: ${a}`,
    `Version: ${VERSION}`,
  ].join('\n');
}

/** The statement a wallet signs to create its mailbox (also inside the key record). chainId defaults to 69797. */
export function createText({ name, address, bundleHash, issued, chainId = MAIL_CHAIN_ID } = {}) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error('createText: the name has 5 to 10 characters a-z 0-9.');
  const a = addr(address, 'createText');
  if (typeof bundleHash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(bundleHash)) throw new Error('createText: bundleHash is 0x + 64 hex.');
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error('createText: chainId must be a positive integer.');
  return [
    'OysBio Mail: create my mailbox',
    `Mailbox: ${name}@oys.bio`,
    `Address: ${a}`,
    `Mail key: ${bundleHash.toLowerCase()}`,
    `Network: OysBio Chain ${chainId}`,
    `Issued: ${isoSeconds(issued, 'createText')}`,
    'This signature sends no transaction and costs nothing.',
  ].join('\n');
}

/** The text the mail Ed25519 key signs to log in: "OysBio Mail login\nOrigin: ..\nAddress: ..\nNonce: ..\nIssued: <ISO>". */
export function loginText({ origin, address, nonce, issued } = {}) {
  return [
    'OysBio Mail login',
    `Origin: ${oneLine(origin, 'loginText origin')}`,
    `Address: ${addr(address, 'loginText')}`,
    `Nonce: ${oneLine(nonce, 'loginText nonce')}`,
    `Issued: ${isoSeconds(issued, 'loginText')}`,
  ].join('\n');
}

// ---- wallet signatures ----
/** One signature, one form: v as 27/28 and the low s (v 0/1 and high s are the same signature written another way). */
export function canonicalSignature(sig65) {
  const raw = bytes(sig65, 'signature');
  if (raw.length !== 65) throw new Error('A wallet signature has 65 bytes.');
  const out = Uint8Array.from(raw);
  let v = out[64];
  if (v < 27) v += 27;
  if (v !== 27 && v !== 28) throw new Error('This is not a wallet signature (v).');
  const n = secp256k1.CURVE.n;
  const r = bigOf(out.subarray(0, 32));
  const s = bigOf(out.subarray(32, 64));
  if (r === 0n || r >= n || s === 0n || s >= n) throw new Error('This is not a wallet signature (r, s).');
  if (s > n >> 1n) {
    out.set(be32(n - s), 32);
    v = v === 27 ? 28 : 27;
  }
  out[64] = v;
  return out;
}

/** EIP-191 personal_sign: the address (0x, lower case) that signed `text`. Throws on a malformed signature. */
export function recoverPersonal(text, sigHex) {
  const msg = typeof text === 'string' ? utf8(text) : bytes(text, 'text');
  const sig = canonicalSignature(sigHex);
  const hash = keccak_256(concatBytes(utf8(`\x19Ethereum Signed Message:\n${msg.length}`), msg));
  const pub = secp256k1.Signature.fromCompact(sig.subarray(0, 64)).addRecoveryBit(sig[64] - 27).recoverPublicKey(hash).toRawBytes(false);
  return '0x' + bytesToHex(keccak_256(pub.subarray(1)).subarray(12));
}

// ---- mail keys ----
/**
 * Signature of mailKeyText(address) -> the mail keys of this wallet. With `address` the signature must recover to it.
 * -> { x, e, ks (secrets), X, E, K (publics), bundle, bundleHex, hash (keccak256 of the bundle, 0x), seed (the 128-byte okm) }
 */
export function keysFrom(sigHex, address = null) {
  const sig = canonicalSignature(sigHex);
  if (address != null) {
    const a = addr(address, 'keysFrom');
    if (recoverPersonal(mailKeyText(a), sig) !== a) throw new Error('This signature is not from this account.');
  }
  return keysFromSeed(hkdf(sha256, sig, KEY_SALT, KEY_INFO, 128));
}

/**
 * The 128-byte okm (keysFrom().seed) -> the same mail keys keysFrom gives. Password sign-in keeps only this seed, wrapped
 * (mail-password.mjs, spec 2.1); it is the smallest mail-key secret and never the wallet's own key.
 */
export function keysFromSeed(seedInput) {
  const okm = Uint8Array.from(bytes(seedInput, 'seed'));
  if (okm.length !== 128) throw new Error('A mail key seed has 128 bytes.');
  const x = okm.slice(0, 32);
  const e = okm.slice(32, 64);
  const kem = ml_kem768.keygen(okm.slice(64, 128));
  const X = x25519.getPublicKey(x);
  const E = ed25519.getPublicKey(e);
  const bundle = concatBytes(Uint8Array.of(VERSION), X, E, kem.publicKey);
  return { x, e, ks: kem.secretKey, X, E, K: kem.publicKey, bundle, bundleHex: toHex(bundle), hash: toHex(keccak_256(bundle)), seed: okm };
}

/** A bundle (bytes, hex, or an object with .bundle such as keysFrom()) -> { X, E, K, hash, bundle }; throws for anything else. */
export function parseBundle(bytesOrHex) {
  let b = bytesOrHex;
  if (b && typeof b === 'object' && !(b instanceof Uint8Array)) b = b.bundle ?? b.bundleHex;
  b = bytes(b, 'bundle');
  if (b.length !== KEY_BYTES || b[0] !== VERSION) throw new Error('This is not an OysBio mail key.');
  const copy = Uint8Array.from(b);
  return { X: copy.slice(1, 33), E: copy.slice(33, 65), K: copy.slice(65), hash: toHex(keccak_256(copy)), bundle: copy };
}
export const bundleHash = (b) => parseBundle(b).hash;

// FIPS 203 7.2 modulus check of an ML-KEM-768 public key: every 12-bit coefficient of the 3 x 256 in the first 1,152 bytes
// is below q = 3329. Done here because @noble/post-quantum 0.4.1 encapsulate() does not catch it (its 12-bit decode does
// not reduce, so ByteEncode12(ByteDecode12(ek)) == ek always holds).
function kemKeyOk(K) {
  if (K.length !== 1184) return false;
  for (let i = 0; i < 1152; i += 3) {
    const c0 = K[i] | ((K[i + 1] & 0x0f) << 8);
    const c1 = (K[i + 1] >> 4) | (K[i + 2] << 4);
    if (c0 >= 3329 || c1 >= 3329) return false;
  }
  return true;
}

/** Can mail be locked for this bundle and its signatures checked? X25519 gives a secret, ML-KEM key passes the modulus check, Ed25519 key is a full-order point. */
export function usableBundle(b) {
  try {
    const P = parseBundle(b);
    x25519.getSharedSecret(rand(32), P.X); // throws for a zero / small-order point
    if (!kemKeyOk(P.K)) return false;
    const pt = ed25519.ExtendedPoint.fromHex(P.E);
    return !pt.isSmallOrder();
  } catch {
    return false;
  }
}

// A key bundle nobody holds: the second slot of mail with one reader. Made fresh and forgotten.
function throwawayBundle() {
  const kem = ml_kem768.keygen(rand(64));
  const X = x25519.getPublicKey(rand(32));
  const E = ed25519.getPublicKey(rand(32));
  return parseBundle(concatBytes(Uint8Array.of(VERSION), X, E, kem.publicKey));
}

function shuffle(list) {
  const r = rand(list.length);
  for (let i = list.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

// ---- Ed25519 ----
// A string message is UTF-8 text (e.g. loginText()); keys and signatures may be bytes or hex.
const msgBytes = (m) => (typeof m === 'string' ? utf8(m) : bytes(m, 'message'));
/** Ed25519 signature (64 bytes) of `bytes` (a string is signed as UTF-8 text) with the secret e. */
export function edSign(e, msg) {
  const k = bytes(e, 'edSign key');
  if (k.length !== 32) throw new Error('edSign: the key has 32 bytes.');
  return ed25519.sign(msgBytes(msg), k);
}
/** Strict (RFC 8032) Ed25519 check; false for anything malformed. */
export function edVerify(E, msg, sig) {
  try {
    const s = bytes(sig, 'signature');
    const P = bytes(E, 'public key');
    if (s.length !== 64 || P.length !== 32) return false;
    return ed25519.verify(s, msgBytes(msg), P, { zip215: false });
  } catch {
    return false;
  }
}

// ---- content JSON (spec 3.4) ----
const TOP_KEYS = ['v', 'k', 'ch', 'id', 'f', 't', 'c', 's', 'd', 'mid', 'irt', 'txt', 'tb', 'h', 'hb', 'a', 'x', 'dr'];
/** Most dropped-attachment notes in one message ("dr", mail from outside only). */
export const MAX_DROPPED = 100;
const DROP_REASONS = ['quota', 'size', 'store'];
const bad = (m) => {
  throw new Error(`mail content: ${m}`);
};
const isObj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o) && [Object.prototype, null].includes(Object.getPrototypeOf(o));
function onlyKeys(o, allowed, where) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(`${where} has an unknown field "${k}"`);
}
function str(v, where, { min = 0, max = Infinity, line = false } = {}) {
  if (typeof v !== 'string') bad(`${where} must be a string`);
  if (v.length < min) bad(`${where} must not be empty`);
  if (v.length > max) bad(`${where} has at most ${max} characters`);
  if (line && CTRL_RE.test(v)) bad(`${where} must not contain line breaks or control characters`);
  return v;
}
const opt = (v, f) => (v === undefined || v === null ? null : f(v));
const mailAddr = (v, where) => str(v, where, { min: 1, max: MAX_ADDRESS, line: true });
function addrList(v, where) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) bad(`${where} must be a list of addresses`);
  if (v.length > MAX_RECIPIENTS) bad(`at most ${MAX_RECIPIENTS} recipients in t and c`);
  return v.map((x, i) => mailAddr(x, `${where}[${i}]`));
}
function blobRef(v, where) {
  if (!isObj(v)) bad(`${where} must be a blob reference { id, k, h, sz }`);
  onlyKeys(v, ['id', 'k', 'h', 'sz'], where);
  if (typeof v.id !== 'string' || !HEX32_RE.test(v.id)) bad(`${where}.id must be 32 lower-case hex characters (no 0x)`);
  if (typeof v.k !== 'string' || !HEX64_RE.test(v.k)) bad(`${where}.k must be 64 lower-case hex characters (no 0x)`);
  if (typeof v.h !== 'string' || !HEX64_RE.test(v.h)) bad(`${where}.h must be 64 lower-case hex characters (no 0x)`);
  if (!Number.isSafeInteger(v.sz) || v.sz < BLOB_OVERHEAD || v.sz > MAX_BLOB + BLOB_OVERHEAD) bad(`${where}.sz must be the stored size (${BLOB_OVERHEAD} to ${MAX_BLOB + BLOB_OVERHEAD})`);
  return { id: v.id, k: v.k, h: v.h, sz: v.sz };
}
function attachment(v, i) {
  const w = `a[${i}]`;
  if (!isObj(v)) bad(`${w} must be an object`);
  onlyKeys(v, ['n', 'ty', 'sz', 'inl', 'cid', 'b'], w);
  const n = str(v.n, `${w}.n`, { min: 1, max: 255, line: true });
  const ty = v.ty === undefined || v.ty === null ? 'application/octet-stream' : str(v.ty, `${w}.ty`, { min: 1, max: 255, line: true });
  if (!Number.isSafeInteger(v.sz) || v.sz < 0 || v.sz > MAX_BLOB) bad(`${w}.sz must be the file size in bytes (0 to ${MAX_BLOB})`);
  if (v.inl !== undefined && typeof v.inl !== 'boolean') bad(`${w}.inl must be true or false`);
  const cid = opt(v.cid, (x) => str(x, `${w}.cid`, { max: 998, line: true }));
  return { n, ty, sz: v.sz, inl: v.inl === true, cid, b: blobRef(v.b, `${w}.b`) };
}
function outsideInfo(v) {
  if (!isObj(v)) bad('x must be an object');
  onlyKeys(v, ['via', 'env', 'spf', 'dkim', 'dmarc'], 'x');
  if (v.via !== undefined && v.via !== 'gateway') bad('x.via must be "gateway"');
  const env = v.env === undefined || v.env === null ? '' : str(v.env, 'x.env', { max: MAX_ADDRESS, line: true });
  const auth = (k) => {
    if (v[k] === undefined || v[k] === null) return 'unknown';
    if (typeof v[k] !== 'string' || !AUTH_RE.test(v[k])) bad(`x.${k} must be a result word such as pass, fail, softfail, none or unknown`);
    return v[k];
  };
  return { via: 'gateway', env, spf: auth('spf'), dkim: auth('dkim'), dmarc: auth('dmarc') };
}
// "dr": attachments the gateway could not store (quota, size or the store), so the reader can name them
function droppedList(v) {
  if (!Array.isArray(v)) bad('dr must be a list of dropped attachments');
  if (v.length > MAX_DROPPED) bad(`at most ${MAX_DROPPED} entries in dr`);
  return v.map((d, i) => {
    const w = `dr[${i}]`;
    if (!isObj(d)) bad(`${w} must be an object { n, s, r }`);
    onlyKeys(d, ['n', 's', 'r'], w);
    const n = str(d.n, `${w}.n`, { min: 1, max: 255, line: true });
    if (!Number.isSafeInteger(d.s) || d.s < 0) bad(`${w}.s must be the file size in bytes`);
    if (!DROP_REASONS.includes(d.r)) bad(`${w}.r must be "quota", "size" or "store"`);
    return { n, s: d.s, r: d.r };
  });
}

// Checks the content shape and returns it normalized (every field present, spec order). kind 1 (wallet) needs f.a and no x;
// kind 2 (gateway, mail from outside) needs f.a = null and x, so outside mail can never claim a wallet as its sender.
function checkContent(c, kind) {
  if (!isObj(c)) bad('the content must be an object');
  onlyKeys(c, TOP_KEYS, 'the content');
  if (c.v !== VERSION) bad('v must be 1');
  if (c.k !== 'mail') bad('k must be "mail"');
  if (!Number.isSafeInteger(c.ch) || c.ch <= 0) bad('ch must be a positive integer (the chain id)');
  if (typeof c.id !== 'string' || !HEX32_RE.test(c.id)) bad('id must be 32 lower-case hex characters (no 0x)');
  if (!isObj(c.f)) bad('f must be an object { a, m, n }');
  onlyKeys(c.f, ['a', 'm', 'n'], 'f');
  const fa = opt(c.f.a, (a) => {
    if (typeof a !== 'string' || !ADDR_RE.test(a)) bad('f.a must be an address 0x + 40 hex or null');
    return a.toLowerCase();
  });
  const f = { a: fa, m: mailAddr(c.f.m, 'f.m'), n: opt(c.f.n, (n) => str(n, 'f.n', { max: 200, line: true })) };
  if (!Array.isArray(c.t)) bad('t must be a list of addresses');
  const t = addrList(c.t, 't');
  const cc = addrList(c.c, 'c');
  if (t.length + cc.length > MAX_RECIPIENTS) bad(`at most ${MAX_RECIPIENTS} recipients in t and c`);
  const s = c.s === undefined || c.s === null ? '' : str(c.s, 's', { max: MAX_SUBJECT, line: true });
  if (!Number.isSafeInteger(c.d) || c.d < 0) bad('d must be unix seconds');
  const mid = opt(c.mid, (x) => str(x, 'mid', { max: 998, line: true }));
  const irt = opt(c.irt, (x) => str(x, 'irt', { max: 998, line: true }));
  const txt = c.txt === undefined || c.txt === null ? '' : str(c.txt, 'txt');
  const tb = opt(c.tb, (x) => blobRef(x, 'tb'));
  const h = opt(c.h, (x) => str(x, 'h'));
  const hb = opt(c.hb, (x) => blobRef(x, 'hb'));
  if (c.a !== undefined && c.a !== null && !Array.isArray(c.a)) bad('a must be a list of attachments');
  const list = c.a || [];
  if (list.length > MAX_ATTACHMENTS) bad(`at most ${MAX_ATTACHMENTS} attachments`);
  const a = list.map(attachment);
  const x = opt(c.x, outsideInfo);
  if (kind === 1 && (f.a === null || x !== null)) bad('wallet mail (kind 1) names its sender address in f.a and has no x');
  if (kind === 2 && (f.a !== null || x === null)) bad('mail from outside (kind 2) has f.a = null and x');
  const dr = opt(c.dr, droppedList) || [];
  if (dr.length && kind !== 2) bad('only mail from outside (kind 2) lists dropped attachments in dr');
  const out = { v: VERSION, k: 'mail', ch: c.ch, id: c.id, f, t, c: cc, s, d: c.d, mid, irt, txt, tb, h, hb, a, x };
  if (dr.length) out.dr = dr; // only when something was dropped: every other message keeps its exact shape
  return out;
}

/**
 * content (spec 3.4) -> packed = kind | Ed25519 signature("oysbio-mail-v1 message" || json) | deflateRaw(json).
 * kind: 1 wallet (e = the sender's mail Ed25519 secret) or 2 gateway (e = the gateway secret). Throws a clear Error for a bad shape.
 * The JSON is the normalized content (absent nullable fields become null, absent c / a become []).
 */
export function packContent(content, { kind, e } = {}) {
  if (kind !== 1 && kind !== 2) throw new Error('packContent: kind must be 1 (wallet) or 2 (gateway).');
  const key = bytes(e, 'packContent key');
  if (key.length !== 32) throw new Error('packContent: e is the 32-byte Ed25519 secret.');
  const json = utf8(JSON.stringify(checkContent(content, kind)));
  if (json.length > MAX_JSON) throw new Error(`mail content: the JSON has at most ${MAX_JSON} bytes; move the HTML or the text to a blob.`);
  const sig = ed25519.sign(concatBytes(L_MSG, json), key);
  const z = deflateSync(json, { level: 9 });
  const out = new Uint8Array(1 + 64 + z.length);
  out[0] = kind;
  out.set(sig, 1);
  out.set(z, 65);
  return out;
}

/** The parts a packed message needs: the smallest of 1/2/4/8 that holds 4 + packedLength; 0 = too big (or not a length). */
export function partsFor(packedLength) {
  if (!Number.isSafeInteger(packedLength) || packedLength < 0) return 0;
  for (const p of PART_SIZES) if (4 + packedLength <= capacity(p)) return p;
  return 0;
}

// ---- sealing (spec 3.1, 3.2) ----
function slotFor(B, eph, EPH, head, mk) {
  const ss1 = x25519.getSharedSecret(eph, B.X);
  const view = hkdf(sha256, ss1, EPH, L_VIEW, 2);
  const { cipherText, sharedSecret } = ml_kem768.encapsulate(B.K);
  const kek = hkdf(sha256, concatBytes(ss1, sharedSecret), concatBytes(EPH, B.X), L_WRAP, 32);
  const wrapped = chacha20poly1305(kek, ZERO12, head).encrypt(mk);
  return concatBytes(view, cipherText, wrapped);
}

/**
 * Lock a packed message for two slot owners: `to` and `second` (null = a throwaway bundle; the same bundle as `to` is also
 * replaced by a throwaway so the two view tags never match). Bundles: bytes, hex or keysFrom()/parseBundle() objects.
 * -> P parts (Uint8Array(8192) each), part 0 first; all of them go in one transaction.
 */
export function sealMail({ packed, to, second = null } = {}) {
  const pk = bytes(packed, 'sealMail packed');
  if (pk.length < 66 || (pk[0] !== 1 && pk[0] !== 2)) throw new Error('sealMail: packed must come from packContent.');
  const P = partsFor(pk.length);
  if (!P) throw new Error(`sealMail: this message does not fit in ${MAX_PARTS} parts; move the HTML or the text to a blob.`);
  const R = parseBundle(to);
  if (!usableBundle(R)) throw new Error('sealMail: the recipient key cannot be used.');
  let S;
  if (second == null) S = throwawayBundle();
  else {
    S = parseBundle(second);
    if (!usableBundle(S)) throw new Error('sealMail: the second key cannot be used.');
    if (equalBytes(S.bundle, R.bundle)) S = throwawayBundle();
  }
  const cap = capacity(P);
  const stream = rand(cap);
  new DataView(stream.buffer, stream.byteOffset, stream.byteLength).setUint32(0, pk.length, false);
  stream.set(pk, 4);

  const eph = rand(32);
  const EPH = x25519.getPublicKey(eph);
  const N = rand(24);
  const mk = rand(32);
  const head = new Uint8Array(HEAD);
  head[0] = T_PART0;
  head[1] = SLOTS;
  head[2] = P;
  head.set(EPH, 3);
  head.set(N, 35);
  const slots = shuffle([R, S]).map((B) => slotFor(B, eph, EPH, head, mk));
  const aad0 = concatBytes(head, ...slots);

  const part0 = new Uint8Array(PART);
  part0.set(aad0, 0);
  part0.set(xchacha20poly1305(mk, N, aad0).encrypt(stream.subarray(0, CAP0)), AAD0);
  const parts = [part0];
  const link = sha256(head).subarray(0, LINK);
  for (let i = 1; i < P; i++) {
    const nonce = hkdf(sha256, mk, N, L_PART(i), 24);
    const aad = concatBytes(aad0, Uint8Array.of(i));
    const p = new Uint8Array(PART);
    p[0] = T_PARTN;
    p[1] = i;
    p.set(link, 2);
    p.set(xchacha20poly1305(mk, nonce, aad).encrypt(stream.subarray(CAP0 + (i - 1) * CAPN, CAP0 + i * CAPN)), 2 + LINK);
    parts.push(p);
  }
  if (parts.some((p) => p.length !== PART)) throw new Error('sealMail: part size');
  return parts;
}

// ---- opening ----
// raw DEFLATE with a hard bound on the output (fed in small pieces, so a deflate bomb stops near `max`)
function inflateBounded(data, max) {
  if (!data.length) return null;
  const chunks = [];
  let total = 0;
  let over = false;
  const inf = new Inflate((chunk) => {
    total += chunk.length;
    if (total > max) over = true;
    else chunks.push(chunk);
  });
  const STEP = 1024;
  for (let o = 0; o < data.length && !over; o += STEP) {
    const end = Math.min(o + STEP, data.length);
    inf.push(data.slice(o, end), end === data.length);
  }
  return over ? null : concatBytes(...chunks);
}

function openBody(ps, mk, aad0, N) {
  const P = ps.length;
  const cap = capacity(P);
  const stream = new Uint8Array(cap);
  stream.set(xchacha20poly1305(mk, N, aad0).decrypt(ps[0].subarray(AAD0)), 0);
  for (let i = 1; i < P; i++) {
    const nonce = hkdf(sha256, mk, N, L_PART(i), 24);
    const aad = concatBytes(aad0, Uint8Array.of(i));
    stream.set(xchacha20poly1305(mk, nonce, aad).decrypt(ps[i].subarray(2 + LINK)), CAP0 + (i - 1) * CAPN);
  }
  const L = new DataView(stream.buffer).getUint32(0, false);
  if (L < 66 || 4 + L > cap) return null;
  const packed = stream.subarray(4, 4 + L);
  const kind = packed[0];
  if (kind !== 1 && kind !== 2) return null;
  const sig = packed.slice(1, 65);
  const json = inflateBounded(packed.subarray(65), MAX_JSON);
  if (!json || !json.length) return null;
  const content = checkContent(JSON.parse(dec.decode(json)), kind);
  return { content, json, kind, sig, id: content.id, parts: P };
}

/**
 * Open a message with my keys (keysFrom()). parts: Uint8Array[] or hex[], part 0 first.
 * slot (optional): the hint from matchHead(), 0 or 1, or { slot }. ML-KEM work is only ever done for a slot whose view tag
 * matches mine; with a hint that slot goes first, and the other slot is tried only if its tag also matches (1 in 65,536 per
 * message), so a real message is never lost to a tag that matched by chance. Any other hint value = no hint.
 * -> null (not for this key, tampered, out of order, malformed) or { content (normalized), json (bytes), kind (1|2), sig, id, parts }.
 * The signature is NOT checked here: verifySigner does that. Never throws.
 */
export function openMail(parts, me, slot = null) {
  try {
    if (!Array.isArray(parts) || parts.length < 1 || parts.length > MAX_PARTS) return null;
    if (!me || !(me.x instanceof Uint8Array) || !(me.X instanceof Uint8Array) || !(me.ks instanceof Uint8Array)) return null;
    const hint = slot !== null && typeof slot === 'object' ? slot.slot : slot;
    const order = hint === 1 ? [1, 0] : [0, 1];
    const ps = parts.map((p) => bytes(p));
    if (ps.some((p) => p.length !== PART)) return null;
    const h = headerOk(ps[0]);
    if (!h.ok || h.parts !== ps.length) return null;
    for (let i = 1; i < ps.length; i++) if (!continuationOk(ps[0], ps[i], i)) return null;
    const p0 = ps[0];
    const head = p0.subarray(0, HEAD);
    const EPH = p0.subarray(3, 35);
    const N = p0.subarray(35, HEAD);
    const aad0 = p0.subarray(0, AAD0);
    const ss1 = x25519.getSharedSecret(me.x, EPH);
    const view = hkdf(sha256, ss1, EPH, L_VIEW, 2);
    for (const s of order) {
      const off = HEAD + s * SLOT;
      if (p0[off] !== view[0] || p0[off + 1] !== view[1]) continue;
      try {
        const ss2 = ml_kem768.decapsulate(p0.subarray(off + 2, off + 1090), me.ks);
        const kek = hkdf(sha256, concatBytes(ss1, ss2), concatBytes(EPH, me.X), L_WRAP, 32);
        const mk = chacha20poly1305(kek, ZERO12, head).decrypt(p0.subarray(off + 1090, off + SLOT));
        const out = openBody(ps, mk, aad0, N);
        if (out) return out;
      } catch {
        // not this slot, or a changed byte: try the other slot, then give up
      }
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Who signed an opened message: 'wallet' (kind 1, signed by the E of senderBundle; an array of bundles is also accepted),
 * 'gateway' (kind 2, signed by gatewayE, 32 bytes or hex), else 'bad'. The caller fetches senderBundle for content.f.a.
 */
export function verifySigner(opened, { senderBundle = null, gatewayE = null } = {}) {
  try {
    if (!opened || !(opened.json instanceof Uint8Array) || !(opened.sig instanceof Uint8Array)) return 'bad';
    const msg = concatBytes(L_MSG, opened.json);
    if (opened.kind === 1) {
      for (const b of Array.isArray(senderBundle) ? senderBundle : [senderBundle]) {
        if (b == null) continue;
        try {
          if (edVerify(parseBundle(b).E, msg, opened.sig)) return 'wallet';
        } catch {
          // not a bundle
        }
      }
      return 'bad';
    }
    if (opened.kind === 2 && gatewayE != null) return edVerify(gatewayE, msg, opened.sig) ? 'gateway' : 'bad';
    return 'bad';
  } catch {
    return 'bad';
  }
}

// ---- cheap checks for the server (no keys) ----
/** Part 0 shape: 8192 bytes, 0xA1, 2 slots, P in 1/2/4/8. -> { ok, parts } (parts 0 when not ok). Never throws. */
export function headerOk(part0) {
  try {
    const p = bytes(part0);
    if (p.length !== PART || p[0] !== T_PART0 || p[1] !== SLOTS || !VALID_P.has(p[2])) return { ok: false, parts: 0 };
    return { ok: true, parts: p[2] };
  } catch {
    return { ok: false, parts: 0 };
  }
}

/** Part i of the message that part0 starts: 8192 bytes, 0xA2, index i (1..P-1), link = sha256(part0[0..59])[0..16]. Never throws. */
export function continuationOk(part0, part, i) {
  try {
    const h = headerOk(part0);
    if (!h.ok || !Number.isInteger(i) || i < 1 || i >= h.parts) return false;
    const p0 = bytes(part0);
    const p = bytes(part);
    if (p.length !== PART || p[0] !== T_PARTN || p[1] !== i) return false;
    return equalBytes(p.subarray(2, 2 + LINK), sha256(p0.subarray(0, HEAD)).subarray(0, LINK));
  } catch {
    return false;
  }
}

// ---- finding my mail in a public feed of part-0 heads (like OysBio Chat) ----
/**
 * Read the public head of part 0, shape checks only (no keys): part0 is the full 8192-byte part 0, or its first HEAD_SCAN
 * (1199) bytes or more, so a feed may serve just the start (head and both view tags). Bytes or hex.
 * -> { P, eph: Uint8Array(32), tags: [Uint8Array(2), Uint8Array(2)], link: Uint8Array(16) } or null. The arrays are copies.
 * link = sha256(part0[0..59])[0..16], the value parts 1..P-1 carry (spec 3.3). Never throws.
 */
export function headOf(part0) {
  try {
    const p = bytes(part0);
    if (p.length < HEAD_SCAN || p.length > PART || p[0] !== T_PART0 || p[1] !== SLOTS || !VALID_P.has(p[2])) return null;
    return {
      P: p[2],
      eph: p.slice(3, 35),
      tags: [p.slice(HEAD, HEAD + 2), p.slice(HEAD + SLOT, HEAD + SLOT + 2)],
      link: sha256(p.subarray(0, HEAD)).slice(0, LINK),
    };
  } catch {
    return null;
  }
}

/**
 * Which slot of a head is mine by its view tag: one X25519 and one short HKDF, no ML-KEM, so a browser can scan many heads.
 * keys: keysFrom() (only .x is used). head: a headOf() result, or part 0 itself (bytes or hex, full or HEAD_SCAN prefix).
 * -> 0 or 1 (the first slot whose tag matches), or -1. A 2-byte tag also matches a stranger's message 2 times in 65,536,
 * so a match means "try openMail(parts, keys, slot)", which returns null for those. Never throws.
 */
export function matchHead(keys, head) {
  try {
    if (!keys || !(keys.x instanceof Uint8Array) || keys.x.length !== 32) return -1;
    const h = head instanceof Uint8Array || typeof head === 'string' ? headOf(head) : head;
    if (!h || !(h.eph instanceof Uint8Array) || h.eph.length !== 32 || !Array.isArray(h.tags) || h.tags.length !== SLOTS) return -1;
    const view = hkdf(sha256, x25519.getSharedSecret(keys.x, h.eph), h.eph, L_VIEW, 2);
    for (let s = 0; s < SLOTS; s++) {
      const t = h.tags[s];
      if (t instanceof Uint8Array && t.length === 2 && t[0] === view[0] && t[1] === view[1]) return s;
    }
    return -1;
  } catch {
    return -1;
  }
}

// ---- key record (spec 3.5) ----
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
/**
 * 0xA0 | 0x01 | chainId u64 | address 20 | bundle 1249 | issued u64 | name length 1 | name | wallet signature 65 | random fill.
 * The signature (personal_sign of createText) must recover to the address; it is stored in canonical form.
 */
export function keyRecord({ chainId, address, bundle, issued, name, signature } = {}) {
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error('keyRecord: chainId must be a positive integer.');
  const a = addr(address, 'keyRecord');
  const B = parseBundle(bundle);
  if (!Number.isSafeInteger(issued) || issued < 0 || issued > MAX_UNIX) throw new Error('keyRecord: issued must be unix seconds.');
  if (typeof name !== 'string' || !NAME_RE.test(name)) throw new Error('keyRecord: the name has 5 to 10 characters a-z 0-9.');
  const sig = canonicalSignature(signature);
  if (recoverPersonal(createText({ name, address: a, bundleHash: B.hash, issued, chainId }), sig) !== a) {
    throw new Error('keyRecord: the signature is not from this address.');
  }
  const out = rand(PART);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let o = 0;
  out[o++] = T_KEYREC;
  out[o++] = 0x01;
  dv.setBigUint64(o, BigInt(chainId), false);
  o += 8;
  out.set(fromHex(a), o);
  o += 20;
  out.set(B.bundle, o);
  o += KEY_BYTES;
  dv.setBigUint64(o, BigInt(issued), false);
  o += 8;
  const nb = utf8(name);
  out[o++] = nb.length;
  out.set(nb, o);
  o += nb.length;
  out.set(sig, o);
  return out;
}

/**
 * A key record from the chain -> null (not a key record) or
 * { chainId, address, bundle (hex), bundleHash, issued, name, signature (hex), valid (signature recovers to address), usable }.
 * Never throws.
 */
export function readKeyRecord(input) {
  try {
    const b = bytes(input);
    if (b.length !== PART || b[0] !== T_KEYREC || b[1] !== 0x01) return null;
    const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const chain = dv.getBigUint64(2, false);
    if (chain === 0n || chain > MAX_SAFE) return null;
    const address = '0x' + bytesToHex(b.subarray(10, 30));
    let o = 30;
    const B = parseBundle(b.slice(o, o + KEY_BYTES));
    o += KEY_BYTES;
    const iss = dv.getBigUint64(o, false);
    o += 8;
    if (iss > BigInt(MAX_UNIX)) return null;
    const n = b[o++];
    if (n < 5 || n > 10) return null;
    const name = dec.decode(b.subarray(o, o + n));
    o += n;
    if (!NAME_RE.test(name)) return null;
    const sig = b.slice(o, o + 65);
    const chainId = Number(chain);
    const issued = Number(iss);
    let valid = false;
    try {
      valid = recoverPersonal(createText({ name, address, bundleHash: B.hash, issued, chainId }), sig) === address;
    } catch {
      valid = false;
    }
    return { chainId, address, bundle: toHex(B.bundle), bundleHash: B.hash, issued, name, signature: toHex(sig), valid, usable: usableBundle(B) };
  } catch {
    return null;
  }
}

// ---- blobs (spec 3.6) ----
/** plain (bytes; a string is UTF-8 text) -> { key (32 random bytes), data = 0xB1 | nonce 24 | XChaCha20-Poly1305 }. At most 10 MiB. */
export function blobEncrypt(plain) {
  const p = typeof plain === 'string' ? utf8(plain) : bytes(plain, 'blobEncrypt plain');
  if (p.length > MAX_BLOB) throw new Error(`blobEncrypt: a blob holds at most ${MAX_BLOB} bytes.`);
  const key = rand(32);
  const nonce = rand(24);
  const ct = xchacha20poly1305(key, nonce, BLOB_AAD).encrypt(p);
  const data = new Uint8Array(1 + 24 + ct.length);
  data[0] = T_BLOB;
  data.set(nonce, 1);
  data.set(ct, 25);
  return { key, data };
}

/** data + key (32 bytes or hex, with or without 0x) -> plain bytes; throws when the data was changed or the key is wrong. */
export function blobDecrypt(data, key) {
  const d = bytes(data, 'blobDecrypt data');
  const k = bytes(key, 'blobDecrypt key');
  if (k.length !== 32) throw new Error('blobDecrypt: the key has 32 bytes.');
  if (d.length < BLOB_OVERHEAD || d.length > MAX_BLOB + BLOB_OVERHEAD || d[0] !== T_BLOB) throw new Error('blobDecrypt: this is not an OysBio mail blob.');
  try {
    return xchacha20poly1305(k, d.subarray(1, 25), BLOB_AAD).decrypt(d.subarray(25));
  } catch {
    throw new Error('blobDecrypt: this file cannot be opened (it was changed, or the key is wrong).');
  }
}

/** The blobRef of stored data: { id, k (64 hex), h (sha256 hex of data), sz (data length) }. */
export function blobRefFor(id, key, data) {
  if (typeof id !== 'string' || !HEX32_RE.test(id)) throw new Error('blobRefFor: id is 32 lower-case hex characters.');
  const k = bytes(key, 'blobRefFor key');
  const d = bytes(data, 'blobRefFor data');
  if (k.length !== 32) throw new Error('blobRefFor: the key has 32 bytes.');
  return { id, k: bytesToHex(k), h: bytesToHex(sha256(d)), sz: d.length };
}

/** Check stored data against its blobRef (size, sha256) and decrypt it; throws when anything does not match. */
export function openBlob(ref, data) {
  const r = blobRef(ref, 'blob');
  const d = bytes(data, 'openBlob data');
  if (d.length !== r.sz || bytesToHex(sha256(d)) !== r.h) throw new Error('openBlob: the stored file does not match its reference.');
  return blobDecrypt(d, r.k);
}
