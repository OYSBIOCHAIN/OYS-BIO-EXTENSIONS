// The Receive QR codes carry the OYS BIO CHAIN mark in the centre (src/core/qr.js). Each test here draws the exact SVG
// string the popup gets to pixels (a small path rasteriser below: the module path, the white window and the mark in
// their own colours) and reads it back with the wallet's own decoder, src/qr-decode.js (qr by Paul Miller, the decoder
// of Pay → Scan a QR code). No browser and no new dependency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { qrSvg, qrModel, LOGO_MAX_SHARE, LOGO_MAX_VERSION, QR_PAD } from '../src/core/qr.js';
import { decodeQR } from '../src/qr-decode.js';

// ---- a rasteriser for the SVG of qrSvg: <rect> ground, <path d fill>, <g transform="translate() scale()"> ----
function parseSvg(svg) {
  const size = Number(/viewBox="0 0 (\d+) (\d+)"/.exec(svg)[1]);
  const layers = [];
  let t = null;
  const re = /<g transform="translate\(([-\d.]+) ([-\d.]+)\) scale\(([-\d.]+)\)">|<\/g>|<path d="([^"]+)" fill="(#[0-9a-f]{6})"\/>/g;
  for (const m of svg.matchAll(re)) {
    if (m[1] !== undefined) t = { x: +m[1], y: +m[2], s: +m[3] };
    else if (m[0] === '</g>') t = null;
    else layers.push({ d: m[4], fill: m[5], t, mark: !!t });
  }
  return { size, layers };
}

// SVG arc (endpoint form) to points, after SVG 1.1 appendix F.6.5 (no axis rotation: qrSvg never writes one)
function arcPoints(x1, y1, rx, ry, rot, fa, fs, x2, y2, out) {
  assert.equal(rot, 0);
  if (rx === 0 || ry === 0) { out.push([x2, y2]); return; }
  const xp = (x1 - x2) / 2, yp = (y1 - y2) / 2;
  const lam = (xp * xp) / (rx * rx) + (yp * yp) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * yp * yp - ry * ry * xp * xp;
  let co = Math.sqrt(Math.max(0, num) / (rx * rx * yp * yp + ry * ry * xp * xp));
  if (fa === fs) co = -co;
  const cxp = (co * rx * yp) / ry, cyp = (-co * ry * xp) / rx;
  const cx = cxp + (x1 + x2) / 2, cy = cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const t1 = ang(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let dt = ang((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!fs && dt > 0) dt -= 2 * Math.PI;
  else if (fs && dt < 0) dt += 2 * Math.PI;
  const n = Math.max(4, Math.ceil(Math.abs(dt) / (Math.PI / 24)));
  for (let i = 1; i <= n; i++) out.push(i === n ? [x2, y2] : [cx + rx * Math.cos(t1 + (dt * i) / n), cy + ry * Math.sin(t1 + (dt * i) / n)]);
}

function pathPolygons(d) {
  const tok = d.match(/[MmLlHhVvAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g);
  assert.equal(tok.join('').length, d.replace(/[\s,]/g, '').length, 'the path holds only M L H V A Z commands and numbers');
  const polys = [];
  let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cur = null;
  const n = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/[A-Za-z]/.test(tok[i])) cmd = tok[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': { const a = n(), b = n(); x = rel ? x + a : a; y = rel ? y + b : b; sx = x; sy = y; cur = [[x, y]]; polys.push(cur); cmd = rel ? 'l' : 'L'; break; }
      case 'L': { const a = n(), b = n(); x = rel ? x + a : a; y = rel ? y + b : b; cur.push([x, y]); break; }
      case 'H': { const a = n(); x = rel ? x + a : a; cur.push([x, y]); break; }
      case 'V': { const b = n(); y = rel ? y + b : b; cur.push([x, y]); break; }
      case 'A': {
        const rx = n(), ry = n(), rot = n(), fa = n(), fs = n(), a = n(), b = n();
        const nx = rel ? x + a : a, ny = rel ? y + b : b;
        arcPoints(x, y, rx, ry, rot, fa, fs, nx, ny, cur);
        x = nx; y = ny; break;
      }
      case 'Z': x = sx; y = sy; break;
      default: throw new Error(`path command ${cmd}`);
    }
  }
  return polys;
}

const rgbOf = (hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16));

// Fills each layer with the nonzero rule, 4 x 4 samples a pixel; returns an RGBA image (white ground)
function rasterize(svg, scale, { skipMark = false } = {}) {
  const { size, layers } = parseSvg(svg);
  const W = Math.ceil(size * scale), H = W, SS = 4;
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (const L of layers) {
    if (skipMark && L.mark) continue;
    const t = L.t || { x: 0, y: 0, s: 1 };
    const rows = Array.from({ length: H * SS }, () => []);
    for (const poly of pathPolygons(L.d)) {
      const pts = poly.map(([px, py]) => [(t.x + px * t.s) * scale * SS, (t.y + py * t.s) * scale * SS]);
      for (let k = 0; k < pts.length; k++) {
        const [ax, ay] = pts[k], [bx, by] = pts[(k + 1) % pts.length];
        if (ay === by) continue;
        const dir = ay < by ? 1 : -1, y0 = Math.min(ay, by), y1 = Math.max(ay, by);
        for (let r = Math.max(0, Math.ceil(y0 - 0.5)); r < Math.min(H * SS, Math.ceil(y1 - 0.5)); r++) {
          const yc = r + 0.5;
          rows[r].push([ax + ((yc - ay) * (bx - ax)) / (by - ay), dir]);
        }
      }
    }
    const cover = new Float32Array(W * H);
    for (let r = 0; r < rows.length; r++) {
      const xs = rows[r].sort((p, q) => p[0] - q[0]);
      let wind = 0;
      for (let k = 0; k < xs.length - 1; k++) {
        wind += xs[k][1];
        if (wind === 0) continue;
        const from = Math.max(0, Math.ceil(xs[k][0] - 0.5)), to = Math.min(W * SS, Math.ceil(xs[k + 1][0] - 0.5));
        for (let c = from; c < to; c++) cover[((r / SS) | 0) * W + ((c / SS) | 0)] += 1 / (SS * SS);
      }
    }
    const [R, G, B] = rgbOf(L.fill);
    for (let p = 0; p < W * H; p++) {
      const a = Math.min(1, cover[p]);
      if (!a) continue;
      data[p * 4] = data[p * 4] * (1 - a) + R * a;
      data[p * 4 + 1] = data[p * 4 + 1] * (1 - a) + G * a;
      data[p * 4 + 2] = data[p * 4 + 2] * (1 - a) + B * a;
    }
  }
  return { width: W, height: H, data, size, scale };
}

// paint a square of the symbol (in modules, centred) in one colour: a larger white window, or the window filled solid
function paintCentre(img, modules, rgb) {
  const c = (img.size / 2) * img.scale, h = (modules / 2) * img.scale;
  for (let y = Math.floor(c - h); y < Math.ceil(c + h); y++) for (let x = Math.floor(c - h); x < Math.ceil(c + h); x++) {
    const p = (y * img.width + x) * 4;
    [img.data[p], img.data[p + 1], img.data[p + 2]] = rgb;
  }
  return img;
}

function boxBlur(img) {
  const { width: W, height: H, data } = img, out = new Uint8ClampedArray(data);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) for (let ch = 0; ch < 3; ch++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += data[((y + dy) * W + x + dx) * 4 + ch];
    out[(y * W + x) * 4 + ch] = s / 9;
  }
  return { ...img, data: out };
}

const read = (img) => decodeQR({ width: img.width, height: img.height, data: img.data }, { timeLimit: 1000 });

// ---- the payloads of Receive and of Pay ----
const ME = '0x8ba1f109551bD432803012645Ac136ddd64DBA72';
const TOKEN = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const PAY = '0x34f8E3A1a7f0dB2c6F2a9eC1b0D5aE7b6c9DaA95';
const PAYLOADS = {
  address: ME,
  'coin request': `ethereum:${ME}@69797?value=25000000000000000000`,
  'coin request, 1,000,000,000 OYS': `ethereum:${ME}@69797?value=1000000000000000000000000000`,
  'token request': `ethereum:${TOKEN}@69797/transfer?address=${ME}&uint256=1000000000000000000000000000`,
  // the largest token amount that keeps the mark (10^29 - 1 smallest units: version 12 at level H) ...
  'token request, largest with the mark': `ethereum:${TOKEN}@69797/transfer?address=${ME}&uint256=${10n ** 29n - 1n}`,
  // ... and the longest request Receive can make, at src/core/pay.js MAX_TOKEN_UNITS (10^36): level M, no mark
  'token request, the largest amount': `ethereum:${TOKEN}@69797/transfer?address=${ME}&uint256=${10n ** 36n}`,
  'oysbio.com pay link': `ethereum:${PAY}@69797/pay?bytes32=0x${'7a'.repeat(32)}&bytes32=0x${'0f3c'.repeat(16)}&value=1000000000000000000000`,
  'long payload': `ethereum:${PAY}@69797/pay?bytes32=0x${'ab12'.repeat(16)}&bytes32=0x${'cd34'.repeat(16)}&value=1&${'x'.repeat(10)}=`.padEnd(600, 'z'),
};

for (const [name, text] of Object.entries(PAYLOADS)) {
  test(`QR with the mark: ${name} decodes (${text.length} characters)`, () => {
    const svg = qrSvg(text, 'QR code of a payment request');
    const m = qrModel(text);
    const share = m.badge ? `${(m.badge.share * 100).toFixed(1)} % of the width` : 'no mark';
    // the realistic picture (mark in its colours) at 4 and 8 px a module, and the window left white
    for (const scale of [4, 8]) assert.equal(read(rasterize(svg, scale)), text, `${name}: ${scale} px a module, ${share}`);
    assert.equal(read(rasterize(svg, 4, { skipMark: true })), text, `${name}: window white`);
    // margin: small (2 px a module) and soft (4 px a module, blurred) still read
    assert.equal(read(rasterize(svg, 2)), text, `${name}: 2 px a module`);
    assert.equal(read(boxBlur(rasterize(svg, 4))), text, `${name}: 4 px a module, blurred`);
    if (m.badge) {
      // margin: the window filled solid ink, and a white square of 30 % of the width (about twice the area), still read
      assert.equal(read(paintCentre(rasterize(svg, 4), m.badge.w, [11, 43, 38])), text, `${name}: window solid`);
      assert.equal(read(paintCentre(rasterize(svg, 4), Math.floor(m.n * 0.3) | 1, [255, 255, 255])), text, `${name}: 30 % window`);
    }
    console.log(`# ${name}: ${text.length} chars, level ${m.ecc}, version ${m.version} (${m.n} modules), ${share}`);
  });
}

test('the payment requests of Receive keep the mark; a payload too long for H falls back to M without it', () => {
  for (const k of ['address', 'coin request', 'coin request, 1,000,000,000 OYS', 'token request', 'token request, largest with the mark']) {
    const m = qrModel(PAYLOADS[k]);
    assert.equal(m.ecc, 'H', k);
    assert.ok(m.badge, k);
    assert.ok(m.version <= LOGO_MAX_VERSION, k);
    assert.match(qrSvg(PAYLOADS[k]), /<g transform=/, k);
  }
  for (const k of ['token request, the largest amount', 'oysbio.com pay link', 'long payload']) {
    const m = qrModel(PAYLOADS[k]);
    assert.equal(m.ecc, 'M', k);
    assert.equal(m.badge, null, k);
    const svg = qrSvg(PAYLOADS[k]);
    assert.doesNotMatch(svg, /<g /, k);
    assert.doesNotMatch(svg, /#072e2b|#0c5f5a/, k);
  }
  // beyond what M can hold the error is a plain Error, as the old code threw too
  assert.throws(() => qrSvg('x'.repeat(3000)), /too long/);
  // qrSvg(text, label) without the mark when asked, level M as before
  assert.equal(qrModel(ME, { logo: false }).ecc, 'M');
});

test('the window of the mark never touches the finder patterns, timing lines, format or version information', () => {
  const seen = new Set();
  for (let len = 1; len <= 260; len++) {
    const m = qrModel(`ethereum:${ME}?`.padEnd(len, '7').slice(0, Math.max(len, 1)));
    if (!m.badge || seen.has(m.version)) continue;
    seen.add(m.version);
    const { n, badge: b } = m;
    const reserved = (r, c) =>
      (r <= 7 && c <= 7) || (r <= 7 && c >= n - 8) || (r >= n - 8 && c <= 7) || // finders and separators
      r === 6 || c === 6 || // timing
      (r === 8 && (c <= 8 || c >= n - 8)) || (c === 8 && (r <= 8 || r >= n - 8)) || // format information
      (m.version >= 7 && ((r <= 5 && c >= n - 11 && c <= n - 9) || (c <= 5 && r >= n - 11 && r <= n - 9))); // version information
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) assert.ok(!(reserved(r, c) && m.inBadge(r, c)), `v${m.version} (${r},${c})`);
    assert.ok(b.share <= LOGO_MAX_SHARE + 1e-9, `v${m.version}: ${b.share}`);
    assert.ok((b.w * b.h) / (n * n) < 0.05, `v${m.version}: area`);
    assert.equal(b.row * 2 + b.h, n, 'centred'); assert.equal(b.col * 2 + b.w, n, 'centred');
    // the mark lies inside its window with white around it
    const x0 = QR_PAD + b.col, y0 = QR_PAD + b.row;
    assert.ok(b.mark.x >= x0 + 0.5 && b.mark.x + b.mark.w <= x0 + b.w - 0.5, `v${m.version}: mark x`);
    assert.ok(b.mark.y >= y0 + 0.45 && b.mark.y + b.mark.h <= y0 + b.h - 0.45, `v${m.version}: mark y`);
    // and the module path leaves the window empty
    const svg = qrSvg(m.text);
    const img = rasterize(svg, 4, { skipMark: true });
    for (let r = b.row; r < b.row + b.h; r++) for (let c = b.col; c < b.col + b.w; c++) {
      const p = (((QR_PAD + r + 0.5) * 4 | 0) * img.width + ((QR_PAD + c + 0.5) * 4 | 0)) * 4;
      assert.equal(img.data[p], 255, `v${m.version}: module (${r},${c}) inside the window is drawn`);
    }
  }
  assert.ok(seen.size >= 8, `versions checked: ${[...seen].join(', ')}`);
});

test('the SVG has no ids, no style, no external reference, and two codes on one page do not clash', () => {
  const a = qrSvg(PAYLOADS.address), b = qrSvg(PAYLOADS['coin request'], 'QR code of a payment request');
  for (const svg of [a, b, a + b]) {
    assert.doesNotMatch(svg, /\bid=|url\(|href|https?:|<image|<use|<style|style=|<script|<foreignObject|@import/i);
    const tags = new Set([...svg.matchAll(/<\/?([a-zA-Z]+)/g)].map((x) => x[1]));
    assert.deepEqual([...tags].sort(), ['g', 'path', 'rect', 'svg']);
  }
  const ids = [...(a + b).matchAll(/\bid="([^"]+)"/g)].map((x) => x[1]);
  assert.equal(new Set(ids).size, ids.length);
  // the label stays meaningful and escaped, and the class the popup styles is kept
  assert.match(a, /^<svg class="qr qr-mark" viewBox="0 0 45 45" role="img" aria-label="QR code of your address">/);
  assert.match(qrSvg(ME, 'Pay <me> "now"'), /aria-label="Pay &lt;me&gt; &quot;now&quot;"/);
  // the mark is the on-light symbol: forest rings and a teal diamond, the modules in the popup's ink
  assert.match(a, /fill="#0b2b26"/);
  assert.match(a, /<path d="M45\.77 63\.43[^"]*" fill="#072e2b"\/><path d="M49 28\.19[^"]*" fill="#0c5f5a"\/>/);
});

test('data modules keep small corners (0.15 module): 0.3 lost codes when Chrome drew version 12 at 178 px and 1x', () => {
  const d = /<path d="([^"]+)" fill="#0b2b26"\/>/.exec(qrSvg(PAYLOADS['token request, largest with the mark']))[1];
  const radii = [...new Set([...d.matchAll(/a([\d.]+) \1 0 0 [01] /g)].map((x) => Number(x[1])))].sort((x, y) => x - y);
  // the finder patterns: 1.5 outside, 0.5 in the hole of the ring, 0.7 the eye; every data module: 0.15
  assert.deepEqual(radii, [0.15, 0.5, 0.7, 1.5]);
});
