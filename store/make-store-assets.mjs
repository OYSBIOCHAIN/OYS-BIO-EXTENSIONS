// The pictures of the Chrome Web Store page and of the public repository, in the look of the wallet (0.10.18).
//   node store/make-store-assets.mjs <screens> [<folder of the public repository>]   (OUT=<folder>: the store pictures go there)
// <screens>: 380 px screens at scale 2 of test/preview.mjs (example data, dark): home (home-chat: four buttons, Chat tab with
//   a count), approve (approve-tx-max), swap (Swap with a quote), bridge (Bridge with its routes, scrolled to them), chat
//   (chat-new), private-home (home-money), inbox (go-inbox-chat-money), review and accounts.
// The ground is the station of the popup (tools/make-stage.mjs): the screens stand on its platform, on the network's floor.
// The file names stay those of the store listing: screenshot-3-send shows Swap and Bridge, screenshot-4-accounts shows Chat.
// STORE_BROWSER: a Chrome or Edge to use instead of the usual places (on a Linux server: chrome-headless-shell).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { grid, line, plate, slab, way, SLOPE, WALLET, LOCK } from '../tools/make-stage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(HERE, '..', 'src');
const [SHOTS, REPO] = process.argv.slice(2).map((p) => path.resolve(p)), STORE = path.resolve(process.env.OUT || HERE);
if (!SHOTS) { console.error('Usage: node store/make-store-assets.mjs <screens> [<public repository>]'); process.exit(2); }
for (const n of ['home', 'approve', 'swap', 'bridge', 'chat', 'private-home', 'inbox', 'review', 'accounts']) if (!fs.existsSync(path.join(SHOTS, `${n}.png`))) throw new Error(`missing ${n}.png in ${SHOTS}`);
const edge = [process.env.STORE_BROWSER || '', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
if (!edge) { console.error('No Edge or Chrome found: set STORE_BROWSER.'); process.exit(2); }
const url = (...p) => pathToFileURL(path.join(...p)).href, shot = (n) => url(SHOTS, `${n}.png`), logo = url(SRC, 'icons', 'logo-horizontal.svg');

const CHAT = 'M5.5 5h13A1.5 1.5 0 0 1 20 6.5v8a1.5 1.5 0 0 1-1.5 1.5H11l-4.5 3.5V16h-1A1.5 1.5 0 0 1 4 14.5v-8A1.5 1.5 0 0 1 5.5 5zM8 9h8M8 12h5';
// The ground of a picture: a wide platform for the screens at (x, y), and on the same line before it a small station with a sign.
const iso = (w, h, { x, y, s, sign, only, bare, back = 0, small = 1.5 }) => {
  const at = (px, py, k, inner) => `<g transform="translate(${px} ${py}) scale(${k})">${inner}</g>`, drop = 10.2, q = Math.tan((SLOPE * Math.PI) / 180);
  const sx = x - back, sy = y + drop * s - back * q - drop * small; // both on one line of the floor
  return `<svg class="iso" width="${w}" height="${h}">${at(x, y, s, way + grid())}${sign ? at(sx, sy, small, line(-7, back / small / 17 + 1)) : at(x, y, s, line(bare ? -14 : only ? -7 : -2.5, 0))}${at(x, y, s, line(0, 12, sign ? (0.2 * small) / s : 0.2) + (bare ? '' : slab()) + (only ? plate(only) : ''))}${sign ? at(sx, sy, small, slab() + plate(sign)) : ''}</svg>`;
};
const css = `
@font-face { font-family: HG; src: url("${url(SRC, 'fonts', 'HostGrotesk.woff2')}") format("woff2"); font-weight: 300 800; }
* { box-sizing: border-box; margin: 0; } html, body { overflow: hidden; background: #04120f; color: #f3f7ee; font-family: HG, "Segoe UI", sans-serif; }
.f { position: relative; overflow: hidden; background: radial-gradient(70% 90% at 84% 30%, #14594e 0, #08332d 46%, #04120f 88%); }
.iso { position: absolute; left: 0; top: 0; } .iso .ln { stroke: #7fa79a; stroke-width: 1.2; stroke-linejoin: round; vector-effect: non-scaling-stroke; } .iso path.ln:not([fill]) { fill: none; } .iso .floor { fill: none; stroke-width: 1; vector-effect: non-scaling-stroke; opacity: .2; } .iso .gl { fill: none; stroke: #062420; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
.logo { position: absolute; left: var(--x); top: var(--y); height: var(--lh); }
.say { position: absolute; left: var(--x); }
h1 { font-weight: 500; letter-spacing: -.052em; line-height: .98; text-wrap: balance; } .say p { color: #b9cfc6; letter-spacing: -.012em; line-height: 1.36; text-wrap: pretty; }
.s { position: absolute; border-radius: 26px; overflow: hidden; box-shadow: 0 34px 60px -34px rgba(0, 0, 0, .8), 0 0 0 1px rgba(232, 246, 236, .2); } .s img { display: block; width: 100%; }
small { position: absolute; left: var(--x); color: #8ba79c; }`;
const store = (title, text, r, shots) => `<div class="f" style="width:1280px;height:800px;--x:80px;--y:72px;--lh:34px">${iso(1280, 800, r)}<img class="logo" src="${logo}">
  <div class="say" style="top:${title.length > 26 ? 246 : 270}px;width:480px"><h1 style="font-size:72px">${title}</h1><p style="font-size:23px;margin-top:26px;width:430px">${text}</p></div>
  ${shots.map(([n, x, y, w, h]) => `<div class="s" style="left:${x}px;top:${y}px;width:${w}px${h ? `;height:${h}px` : ''}"><img src="${shot(n)}"></div>`).join('')}
  <small style="bottom:40px;font-size:15px;width:480px;line-height:1.4;text-wrap:balance">Example balances. Audited internally; external audit once funding is available. Start with small amounts.</small></div>`;
const ONE = (n) => [[n, 800, 98, 380]];
const TWO = (a, b) => [[a, 590, 176, 320], [b, 900, 76, 340]];
const ON_ONE = { x: 990, y: 606, s: 5.4, back: 316 }, ON_TWO = { x: 915, y: 606, s: 7 };
const ASSETS = [
  [STORE, 'screenshot-1-home.png', 1280, 800, 1, store('Your coins. Your keys.', 'OysBio Chain and every EVM network you add, in one wallet.', { ...ON_ONE, sign: WALLET }, ONE('home'))],
  [STORE, 'screenshot-2-approve.png', 1280, 800, 1, store('Know what you sign.', 'Every request waits for you and says in plain words what it can do, also when it asks for everything.', { ...ON_ONE, sign: LOCK }, ONE('approve'))],
  [STORE, 'screenshot-3-send.png', 1280, 800, 1, store('Swap and bridge.', 'Swap on OysBio DeFi, or bridge between chains from the same screen. Each route shows what arrives and what it costs.', ON_TWO, TWO('swap', 'bridge'))],
  [STORE, 'screenshot-4-accounts.png', 1280, 800, 1, store('Chat next to your coins.', 'On OysBio Chain, messages have their own tab on the home screen, with a count of what is new. Only you can open a private message.', { ...ON_ONE, sign: CHAT }, ONE('chat'))],
  [STORE, 'screenshot-5-private.png', 1280, 800, 1, store('Private, if you want.', 'An optional trial, with a limit and not in every country. A private transfer to you shows on the home screen, and the proofs are made on your computer.', ON_TWO, TWO('private-home', 'inbox'))],
  [STORE, 'promo-small-440x280.png', 440, 280, 1, `<div class="f" style="width:440px;height:280px;--x:30px;--y:30px;--lh:22px">${iso(440, 280, { x: 322, y: 176, s: 2.1, only: WALLET })}<img class="logo" src="${logo}"><div class="say" style="bottom:30px"><h1 style="font-size:40px">OysBio<br>Wallet</h1></div></div>`],
  // the wide tile of the store: no small print, it is shown reduced
  [STORE, 'promo-marquee-1400x560.png', 1400, 560, 1, `<div class="f" style="width:1400px;height:560px;--x:88px;--y:72px;--lh:38px">${iso(1400, 560, { x: 1120, y: 420, s: 7, sign: WALLET, back: 380, small: 1.7 })}<img class="logo" src="${logo}"><div class="say" style="bottom:76px;width:700px"><h1 style="font-size:92px">OysBio Wallet</h1><p style="font-size:29px;margin-top:22px;width:640px">Hold, send and bridge on every EVM chain.<br>Swap and chat on OysBio.<br>Your keys stay in your browser.</p></div><div class="s" style="left:930px;top:76px;width:380px"><img src="${shot('home')}"></div></div>`],
  ...(REPO ? [
    [path.join(REPO, '.github', 'assets'), 'oysbio-wallet-github-banner.png', 1280, 400, 2, `<div class="f" style="width:1280px;height:400px;--x:72px;--y:52px;--lh:34px">${iso(1280, 400, { x: 1033, y: 320, s: 6, sign: WALLET, back: 320, small: 1.4 })}<img class="logo" src="${logo}"><div class="say" style="bottom:56px;width:640px"><h1 style="font-size:66px">Your keys stay in your browser.</h1></div>${`<div class="s" style="left:868px;top:54px;width:330px"><img src="${shot('home')}"></div>`}</div>`],
    [path.join(REPO, '.github', 'assets'), 'oysbio-wallet-screens.png', 1280, 610, 2, `<div class="f" style="width:1280px;height:610px">${iso(1280, 610, { x: 640, y: 300, s: 4, bare: true })}${['home', 'review', 'approve', 'accounts'].map((n, i) => `<div class="s" style="left:${36 + i * 306}px;top:${62 + (i % 2) * 30}px;width:290px"><img src="${shot(n)}"></div>`).join('')}</div>`],
  ] : []),
];

// port 0: the browser picks a free port (fixed ports can fall in ranges Windows reserves for Hyper-V)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oys-store-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const flags = ['--headless=new', '--disable-gpu', '--no-first-run', '--allow-file-access-from-files', '--remote-debugging-port=0', `--user-data-dir=${tmp}`];
if (process.platform === 'linux') flags.push('--no-sandbox', '--disable-dev-shm-usage');
const browser = spawn(edge, [...flags, 'about:blank'], { stdio: 'ignore' });
try {
  let page, port = 0;
  for (let i = 0; i < 100 && !page; i++) {
    if (!port) { try { port = Number(fs.readFileSync(path.join(tmp, 'DevToolsActivePort'), 'utf8').split(/\s/)[0]) || 0; } catch {} }
    if (port) { try { page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page'); } catch {} }
    if (!page) await sleep(200);
  }
  if (!page) throw new Error('the browser did not start');
  const ws = new WebSocket(page.webSocketDebuggerUrl), pend = new Map(); let id = 0;
  await new Promise((r) => (ws.onopen = r));
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m.result); pend.delete(m.id); } };
  const cdp = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await cdp('Page.enable');
  for (const [dir, name, w, h, scale, body] of ASSETS) {
    const file = path.join(tmp, `${name}.html`);
    fs.writeFileSync(file, `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body>${body}</body></html>`);
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false });
    await cdp('Page.navigate', { url: pathToFileURL(file).href });
    await sleep(500);
    await cdp('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => Promise.all([...document.images].map((x) => x.decode())))', awaitPromise: true });
    const r = await cdp('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, name), Buffer.from(r.data, 'base64'));
    console.log(`${name} ${w * scale}x${h * scale}`);
  }
  ws.close();
} finally { browser.kill(); }
