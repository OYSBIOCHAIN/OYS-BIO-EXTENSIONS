// The ground of the popup: your account as one small station on the network's floor, in the isometric line drawing of the map on
// oys.bio. `node tools/make-stage.mjs` writes the drawing into src/popup.html between its two marks (--check only compares).
// It is plain inline SVG: no script draws it, and popup.css alone moves the light on the line (transform and opacity).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const TILT = 0.56, S = Math.sin(TILT), C = Math.cos(TILT), A = Math.SQRT1_2; // the same eye as the map
const K = 24; // px for one unit of the floor
export const SLOPE = (Math.atan(S) * 180) / Math.PI; // the angle of a line on the floor, for the lane in popup.css
const P = { edge: '#7fa79a', top: '#123f39', foot: '#0f342e', mint: '#a9e8cb', ink: '#062420', floor: '#5d8579', pipe: '#2f6a5d' };
const SLAB = 2.7, PIPE = 0.2;

const n1 = (v) => String(Math.round(v * 10) / 10).replace('-0.', '-.').replace(/^0\./, '.').replace(/^-?0$/, '0');
const px = (x, y, z) => [(x - z) * A * K, ((x + z) * A * S - y * C) * K];
const path = (pts, close = true) => pts.map(([x, y], i) => `${i ? (i === 1 ? 'L' : ' ') : 'M'}${n1(x)} ${n1(y)}`).join('') + (close ? 'z' : '');
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, k) => '#' + rgb(a).map((v, i) => Math.round(v + (rgb(b)[i] - v) * k).toString(16).padStart(2, '0')).join('');
const round = (w, d, r, n = 5) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sy], q) => Array.from({ length: n + 1 }, (_, i) => { const a = ((q + i / n) * Math.PI) / 2; return [sx * (w / 2 - r) + r * Math.cos(a), sy * (d / 2 - r) + r * Math.sin(a)]; }));
function hull(pts) {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (q) => { const s = []; for (const t of q) { while (s.length > 1 && cr(s[s.length - 2], s[s.length - 1], t) <= 0) s.pop(); s.push(t); } s.pop(); return s; };
  return [...half(p), ...half(p.reverse())];
}
const tag = (d, attrs) => `<path d="${d}"${Object.entries(attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}/>`;

// a flat plate: its right side, its left side and its top
function box(y, h, color, { cls = '', lid = true } = {}) {
  const o = round(SLAB, SLAB, 0.42), top = o.map(([a, b]) => px(a, y + h, b)), low = o.map(([a, b]) => px(a, y, b)), all = hull([...top, ...low]);
  const [mx, my] = px(SLAB / 2 - 0.12, y, SLAB / 2 - 0.12), left = hull([...top, ...low].filter((p) => p[0] <= mx + 0.1).concat([[mx, my], [mx, my - h * C * K]]));
  const c = cls ? { class: cls } : {};
  return tag(path(all), { fill: mix(P.ink, color, 0.58), ...c }) + tag(path(left), { fill: mix(P.ink, color, 0.8), ...c })
    + (lid ? tag(path(top), { fill: color }) + tag(path(all), { class: 'ln' }) + tag(path(top), { class: 'ln' }) : '');
}
// the upright plate of the station, with its thickness behind it
const TILE = { w: 1.3, h: 2, x: -0.5, z: -0.3 };
function upright(color) {
  const pts = round(TILE.w, TILE.h, 0.24).map(([a, b]) => [a + TILE.x, b + TILE.h / 2]);
  const front = pts.map(([a, b]) => px(a, b, TILE.z)), back = pts.map(([a, b]) => px(a, b, TILE.z - 0.28));
  if (!color) return tag(path(front), { class: 'ln free' });
  return tag(path(hull([...front, ...back])), { fill: mix(P.ink, color, 0.62), class: 'ln' }) + tag(path(front), { fill: color, class: 'ln' });
}
const [tx, ty] = px(TILE.x, TILE.h / 2, TILE.z), q = (0.84 * TILE.w) / 24;
const glyph = (d) => `<path class="gl" transform="matrix(${[A * K * q, A * S * K * q, 0, C * K * q, tx, ty].map((v) => +v.toFixed(3)).join(' ')}) translate(-12 -12)" d="${d}"/>`;
export const WALLET = 'M19 7V5.5A1.5 1.5 0 0 0 17.5 4H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2H5M16.4 13.5h.2';
export const LOCK = 'M7 11h10a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V13a2 2 0 0 1 2-2zM8 11V7.5a4 4 0 0 1 8 0V11';

const base = -0.5; // the floor; the station's top is 0
const shade = (pts, o) => tag(path(pts), { fill: '#000', opacity: o });
export const line = (from, to, w = PIPE) => tag(path([px(from, base, -w / 2), px(to, base, -w / 2), px(to, base, w / 2), px(from, base, w / 2)]), { fill: 'url(#way)' });
// the line comes out of the dark well below the logo of the header
export const way = `<linearGradient id="way" gradientUnits="userSpaceOnUse" x1="-100" y1="0" x2="-40" y2="0"><stop stop-color="${P.pipe}" stop-opacity="0"/><stop offset="1" stop-color="${P.pipe}"/></linearGradient>`
  // and the floor is seen around the station only, not under the words at the left
  + `<radialGradient id="near" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="230"><stop offset=".25" stop-color="${P.floor}"/><stop offset="1" stop-color="${P.floor}" stop-opacity="0"/></radialGradient>`;
// the floor: lines of a wide grid, one path
export const grid = () => { const g = []; for (let i = -8; i <= 8; i++) { const v = i * 2.7 + 1.35; g.push(path([px(v, base, -26), px(v, base, 26)], false), path([px(-26, base, v), px(26, base, v)], false)); } return tag(g.join(''), { class: 'floor', stroke: 'url(#near)' }); };

// the platform, and the upright plate with a sign on it (also for the pictures of the store, store/make-store-assets.mjs)
export const slab = () => shade(round(SLAB, SLAB, 0.42).map(([a, b]) => px(a + 0.22, base, b + 0.22)), 0.3)
  + box(base, 0.17, P.foot) + box(base + 0.17, 0.09, P.mint, { cls: 'rim', lid: false }) + box(base + 0.26, 0.24, P.top);
const under = () => shade(round(TILE.w + 0.2, 0.5, 0.2).map(([a, b]) => px(a + TILE.x + 0.12, 0, b + TILE.z + 0.02)), 0.28);
export const plate = (sign) => under() + upright(P.mint) + glyph(sign);

export function stage() {
  const svg = (cls, inner) => `<svg${cls ? ` class="${cls}"` : ''} width="1" height="1">${inner}</svg>`;
  return `<div id="station">${svg('', way + grid() + line(-7, 6))}<i class="lane"><i class="light"></i></i><i class="lane in"><i class="light"></i></i><i class="lane out"><i class="light"></i></i>`
    + svg('', slab())
    + svg('tile', under() + `<g class="empty">${upright()}</g><g class="full">${upright(P.mint)}<g class="lock">${glyph(LOCK)}</g><g class="mine">${glyph(WALLET)}</g></g>`) + '</div>';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const file = new URL('../src/popup.html', import.meta.url), was = fs.readFileSync(file, 'utf8');
  const now = was.replace(/(<div id="stage" aria-hidden="true">)[\s\S]*?(<\/div>\n  <div id="app")/, (_, a, b) => a + stage() + b);
  if (process.argv.includes('--check')) { if (now !== was) { console.error('src/popup.html holds another drawing: node tools/make-stage.mjs'); process.exit(1); } } else fs.writeFileSync(file, now);
  console.log(`the stage: ${stage().length} bytes, a line of the floor at ${SLOPE.toFixed(2)} degrees`);
}
