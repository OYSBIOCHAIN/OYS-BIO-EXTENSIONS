// The QR codes of the wallet (Receive: the address, and a payment request with its amount). qrcode-generator (MIT,
// pinned in package-lock.json) makes the symbol; this file draws it as one inline SVG with no ids, no style attribute
// and no external reference, so the popup's Content-Security-Policy is untouched and two codes can share a page.
//
// The OYS BIO CHAIN symbol sits in the centre (the on-light colours of the logo package: forest rings, teal diamond),
// in a window of whole modules that is left white. A code with the mark uses error correction level H (about 30 % of
// the code words can be lost); the window is at most 22 % of the symbol width (under 5 % of its area), never touches
// the finder patterns, timing lines, format or version information, and the 4-module quiet zone stays. When H would
// need more than version 12 (65 modules, about 2.25 px a module in the 164 px card of a named account; version 13 did
// not read back at 1x there in a browser) the code falls back to level M without the mark, which keeps the modules
// larger. On the OysBio networks every coin request keeps the mark, and every token request below 10^29 smallest units
// (just under 100 billion of an 18-decimal token). test/qr-logo.test.mjs draws these SVGs to pixels and reads them
// back with the wallet's own decoder (src/qr-decode.js).
import qrcode from 'qrcode-generator';
import { html } from './safe-html.js';

export const QR_PAD = 4;
export const QR_INK = '#0b2b26';
export const LOGO_MAX_SHARE = 0.22;
export const LOGO_MIN_VERSION = 2;
export const LOGO_MAX_VERSION = 12;
// Corner radius of a data module, in modules. Only a corner with no dark neighbour on either side is rounded, so
// every module keeps its full square centre (that is where a scanner samples) and touching modules stay one shape.
// 0.15, not 0.3: drawn by Chrome at 178 px and 1x, 0.3 read back 38 of 40 version-12 token requests; 0.15 read 40 of 40
// there and 48 of 48 at every width from 148 to 196 px, the same as square modules.
const RADIUS = 0.15;
// The finder patterns stay solid squares: a 7x7 ring and a 3x3 centre, only their outer corners slightly softened.
const FINDER_RADIUS = 1.5;
const EYE_RADIUS = 0.7;
// White between the mark and the edge of its window, in modules.
const MARGIN_X = 0.6;
const MARGIN_Y = 0.5;

// src/icons/logo.svg (OYS BIO CHAIN symbol: rings r=30, stroke 6, cut where the other ring passes over) redrawn as
// plain filled outlines in a 98 x 66 box: the rings' gaps follow the 12-unit band of the original masks exactly.
const MARK_W = 98;
const MARK_H = 66;
const MARK_RINGS = 'M45.77 63.43A33 33 0 1 1 57.02 55.63A24 24 0 0 1 51.39 52.77A27 27 0 1 0 40.14 59.04A36 36 0 0 0 45.77 63.43Z' +
  'M52.23 2.57A33 33 0 1 1 40.98 10.37A24 24 0 0 1 46.61 13.23A27 27 0 1 0 57.86 6.96A36 36 0 0 0 52.23 2.57Z';
const MARK_DIAMOND = 'M49 28.19L53.81 33L49 37.81L44.19 33Z';
const FOREST = '#072e2b';
const TEAL = '#0c5f5a';

const num = (v) => String(Math.round(v * 1000) / 1000);

function make(text, ecc) {
  try {
    const q = qrcode(0, ecc);
    q.addData(String(text));
    q.make();
    return q;
  } catch {
    return null;
  }
}

const largestOdd = (x) => { const k = Math.floor(x); return k % 2 ? k : k - 1; };
const smallestOdd = (x) => { const k = Math.ceil(x - 1e-9); return k % 2 ? k : k + 1; };

// The window of the mark, in modules of the symbol (row/col from its top-left corner, quiet zone not counted).
function badgeOf(n) {
  const w = largestOdd(LOGO_MAX_SHARE * n);
  const markW = w - 2 * MARGIN_X;
  const markH = (markW * MARK_H) / MARK_W;
  const h = smallestOdd(markH + 2 * MARGIN_Y);
  return {
    row: (n - h) / 2, col: (n - w) / 2, w, h, share: w / n,
    mark: { x: QR_PAD + n / 2 - markW / 2, y: QR_PAD + n / 2 - markH / 2, w: markW, h: markH },
  };
}

// What qrSvg draws: level, version, size and, when there is one, the window of the mark.
export function qrModel(text, { logo = true } = {}) {
  let q = logo ? make(text, 'H') : null;
  let ecc = 'H';
  let version = q ? (q.getModuleCount() - 17) / 4 : 0;
  if (!q || version < LOGO_MIN_VERSION || version > LOGO_MAX_VERSION) {
    q = make(text, 'M');
    ecc = 'M';
    if (!q) throw new Error('The text is too long for a QR code');
  }
  const n = q.getModuleCount();
  version = (n - 17) / 4;
  const badge = ecc === 'H' ? badgeOf(n) : null;
  const inBadge = (r, c) => !!badge && r >= badge.row && r < badge.row + badge.h && c >= badge.col && c < badge.col + badge.w;
  return { text: String(text), ecc, version, n, pad: QR_PAD, size: n + QR_PAD * 2, badge, isDark: (r, c) => q.isDark(r, c), inBadge };
}

const inFinder = (n, r, c) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);

// A rounded rectangle, clockwise (cw) or counter-clockwise (a hole under the nonzero rule).
function box(x, y, w, h, r, cw = true) {
  const k = num(r);
  if (!(r > 0)) return cw ? `M${num(x)} ${num(y)}h${num(w)}v${num(h)}h-${num(w)}z` : `M${num(x)} ${num(y)}v${num(h)}h${num(w)}v-${num(h)}z`;
  const iw = num(w - 2 * r), ih = num(h - 2 * r);
  if (cw) return `M${num(x + r)} ${num(y)}h${iw}a${k} ${k} 0 0 1 ${k} ${k}v${ih}a${k} ${k} 0 0 1 -${k} ${k}h-${iw}a${k} ${k} 0 0 1 -${k} -${k}v-${ih}a${k} ${k} 0 0 1 ${k} -${k}z`;
  return `M${num(x + r)} ${num(y)}a${k} ${k} 0 0 0 -${k} ${k}v${ih}a${k} ${k} 0 0 0 ${k} ${k}h${iw}a${k} ${k} 0 0 0 ${k} -${k}v-${ih}a${k} ${k} 0 0 0 -${k} -${k}z`;
}

// One horizontal run of dark modules; a corner is rounded when neither of its two neighbours is dark.
function run(x, y, len, tl, tr, br, bl) {
  const R = RADIUS, k = num(R);
  let s = `M${num(x + (tl ? R : 0))} ${y}h${num(len - (tl ? R : 0) - (tr ? R : 0))}`;
  if (tr) s += `a${k} ${k} 0 0 1 ${k} ${k}`;
  s += `v${num(1 - (tr ? R : 0) - (br ? R : 0))}`;
  if (br) s += `a${k} ${k} 0 0 1 -${k} ${k}`;
  s += `h-${num(len - (br ? R : 0) - (bl ? R : 0))}`;
  if (bl) s += `a${k} ${k} 0 0 1 -${k} -${k}`;
  if (tl) s += `v-${num(1 - (bl ? R : 0) - R)}a${k} ${k} 0 0 1 ${k} -${k}`;
  return s + 'z';
}

export function qrPath(m) {
  const { n, pad } = m;
  const on = new Uint8Array(n * n);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m.isDark(r, c) && !inFinder(n, r, c) && !m.inBadge(r, c)) on[r * n + c] = 1;
  const at = (r, c) => r >= 0 && c >= 0 && r < n && c < n && on[r * n + c] === 1;
  let d = '';
  for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    const x = c + pad, y = r + pad;
    d += box(x, y, 7, 7, FINDER_RADIUS) + box(x + 1, y + 1, 5, 5, FINDER_RADIUS - 1, false) + box(x + 2, y + 2, 3, 3, EYE_RADIUS);
  }
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n;) {
      if (!at(r, c)) { c++; continue; }
      let e = c;
      while (at(r, e + 1)) e++;
      d += run(c + pad, r + pad, e - c + 1, !at(r - 1, c), !at(r - 1, e), !at(r + 1, e), !at(r + 1, c));
      c = e + 1;
    }
  }
  return d;
}

function markSvg(b) {
  const { x, y, w } = b.mark;
  return html`<g transform="translate(${num(x)} ${num(y)}) scale(${(w / MARK_W).toFixed(5)})"><path d="${MARK_RINGS}" fill="${FOREST}"/><path d="${MARK_DIAMOND}" fill="${TEAL}"/></g>`;
}

// The code as html`` for the popup (core/safe-html.js escapes the label); qrSvg below is the same drawing as a string.
export function qrHtml(text, label = 'QR code of your address', opts = {}) {
  const m = qrModel(text, opts);
  const s = m.size;
  return html`<svg class="qr${m.badge ? ' qr-mark' : ''}" viewBox="0 0 ${s} ${s}" role="img" aria-label="${label}"><rect width="${s}" height="${s}" fill="#ffffff"/><path d="${qrPath(m)}" fill="${QR_INK}"/>${m.badge ? markSvg(m.badge) : ''}</svg>`;
}
// Same name and arguments as the popup's earlier qrSvg: the drawing as text, for the tests and tools that read it.
export function qrSvg(text, label, opts) {
  return String(qrHtml(text, label, opts));
}
