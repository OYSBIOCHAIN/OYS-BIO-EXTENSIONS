// OYS-264: new and re-sealed vaults use ITERATIONS; vaults made with fewer (600,000 until 0.10.3) still open and are re-sealed at the next unlock.
export const ITERATIONS = 1000000;
const MIN_OPEN = 100000, MAX_OPEN = 20000000; // what a stored box may say: a damaged or foreign box cannot make the wallet hang
export const needsUpgrade = (box) => !!box && Number(box.iterations) < ITERATIONS;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const toB64 = (u8) => {
  let s = '';
  for (const b of u8) s += String.fromCharCode(b);
  return btoa(s);
};
export const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}
const importRaw = (raw) => crypto.subtle.importKey('raw', fromB64(raw), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);

async function sealWith(key, salt, iterations, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(data))));
  return { v: 1, kdf: 'pbkdf2-sha256', iterations, salt, iv: toB64(iv), ct: toB64(ct) };
}

export async function createBox(password, data) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt, ITERATIONS);
  const box = await sealWith(key, toB64(salt), ITERATIONS, data);
  return { box, keyRaw: toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key))) };
}

export async function openBox(password, box) {
  if (!box || box.v !== 1 || box.kdf !== 'pbkdf2-sha256') throw new Error('Unknown vault format.');
  if (!Number.isInteger(box.iterations) || box.iterations < MIN_OPEN || box.iterations > MAX_OPEN) throw new Error('Unknown vault format.');
  const key = await deriveKey(password, fromB64(box.salt), box.iterations);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.ct));
  } catch {
    throw new Error('Wrong password.');
  }
  return { data: JSON.parse(dec.decode(plain)), keyRaw: toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key))) };
}

export async function resealBox(keyRaw, box, data) {
  return sealWith(await importRaw(keyRaw), box.salt, box.iterations, data);
}

// Other data under the same key (0.8.0): readable only while the wallet is unlocked.
export async function sealWithKey(keyRaw, data) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await importRaw(keyRaw), enc.encode(JSON.stringify(data))));
  return { v: 1, iv: toB64(iv), ct: toB64(ct) };
}
export async function openWithKey(keyRaw, sealed) {
  return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(sealed.iv) }, await importRaw(keyRaw), fromB64(sealed.ct))));
}

// A simple strength meter for the setup screen: 0 (empty) .. 4 (strong). Length first, then the kinds of characters; a short list of the commonest
// passwords and runs of one character never pass 1. Advice only: the wallet's own minimum (8 characters) stays the rule.
const COMMON = ['password', '12345678', '123456789', '1234567890', 'qwertyui', 'qwerty123', 'iloveyou', 'abc12345', 'password1', '11111111', 'letmein1', 'admin123', 'welcome1'];
export function passwordStrength(pw) {
  const p = String(pw || '');
  if (!p) return { score: 0, label: '' };
  const lower = p.toLowerCase();
  if (COMMON.some((c) => lower.includes(c)) || /^(.)\1+$/.test(p) || p.length < 8) return { score: 1, label: 'Weak' };
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  const points = (p.length >= 12 ? 1 : 0) + (p.length >= 16 ? 1 : 0) + (kinds >= 3 ? 1 : 0) + (kinds >= 2 ? 1 : 0) + (new Set(p).size >= 6 ? 0 : -1);
  const score = Math.max(1, Math.min(4, points));
  return { score, label: ['', 'Weak', 'Fair', 'Good', 'Strong'][score] };
}
