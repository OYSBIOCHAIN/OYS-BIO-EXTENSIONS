// The pictures of the Chrome Web Store page and of the public repository, in the look of the wallet (0.10.18).
//   node store/make-store-assets.mjs <screens> <rings.png> [<folder of the public repository>]
// <screens>: 380 px screens at scale 2 of test/preview.mjs (example data, dark): home (home-chat: four buttons, Chat tab with
//   a count), approve (approve-tx-max), swap (Swap with a quote), bridge (Bridge with its routes, scrolled to them), chat
//   (chat-new), private-home (home-money), inbox (go-inbox-chat-money), review and accounts.
// <rings.png>: the ring pictures cover0.png … cover7.png (audit/rings-20261217, scenes cover0 to cover7) stand in this folder.
// The file names stay those of the store listing: screenshot-3-send shows Swap and Bridge, screenshot-4-accounts shows Chat.
// STORE_BROWSER: a Chrome or Edge to use instead of the usual places (on a Linux server: chrome-headless-shell).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), SRC = path.join(HERE, '..', 'src');
const [SHOTS, RINGS, REPO] = process.argv.slice(2).map((p) => path.resolve(p));
if (!SHOTS || !RINGS) { console.error('Usage: node store/make-store-assets.mjs <screens> <rings> [<public repository>]'); process.exit(2); }
for (const n of ['home', 'approve', 'swap', 'bridge', 'chat', 'private-home', 'inbox', 'review', 'accounts']) if (!fs.existsSync(path.join(SHOTS, `${n}.png`))) throw new Error(`missing ${n}.png in ${SHOTS}`);
const edge = [process.env.STORE_BROWSER || '', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/chromium'].find((p) => p && fs.existsSync(p));
if (!edge) { console.error('No Edge or Chrome found: set STORE_BROWSER.'); process.exit(2); }
const url = (...p) => pathToFileURL(path.join(...p)).href, shot = (n) => url(SHOTS, `${n}.png`), ring = (n) => url(RINGS, `cover${n}.png`), logo = url(SRC, 'icons', 'logo-horizontal.svg');

const css = `
@font-face { font-family: HG; src: url("${url(SRC, 'fonts', 'HostGrotesk.woff2')}") format("woff2"); font-weight: 300 800; }
* { box-sizing: border-box; margin: 0; } html, body { overflow: hidden; background: #04120f; color: #f3f7ee; font-family: HG, "Segoe UI", sans-serif; }
.f { position: relative; overflow: hidden; background: radial-gradient(70% 90% at 84% 30%, #14594e 0, #08332d 46%, #04120f 88%); }
.f > .rings { position: absolute; mix-blend-mode: screen; }
.logo { position: absolute; left: var(--x); top: var(--y); height: var(--lh); }
.say { position: absolute; left: var(--x); }
h1 { font-weight: 500; letter-spacing: -.052em; line-height: .98; text-wrap: balance; } .say p { color: #b9cfc6; letter-spacing: -.012em; line-height: 1.36; text-wrap: pretty; }
.s { position: absolute; border-radius: 26px; overflow: hidden; box-shadow: 0 34px 60px -34px rgba(0, 0, 0, .8), 0 0 0 1px rgba(232, 246, 236, .2); } .s img { display: block; width: 100%; }
small { position: absolute; left: var(--x); color: #8ba79c; }`;
const store = (title, text, r, shots) => `<div class="f" style="width:1280px;height:800px;--x:80px;--y:72px;--lh:34px"><img class="rings" style="width:1428px;height:800px;left:${r.x}px;top:0;opacity:${r.o ?? 1};${r.flip ? 'transform:scaleY(-1)' : ''}" src="${ring(r.n)}"><img class="logo" src="${logo}">
  <div class="say" style="top:${title.length > 26 ? 246 : 270}px;width:480px"><h1 style="font-size:72px">${title}</h1><p style="font-size:23px;margin-top:26px;width:430px">${text}</p></div>
  ${shots.map(([n, x, y, w, h]) => `<div class="s" style="left:${x}px;top:${y}px;width:${w}px${h ? `;height:${h}px` : ''}"><img src="${shot(n)}"></div>`).join('')}
  <small style="bottom:40px;font-size:15px;width:480px;line-height:1.4;text-wrap:balance">Example balances. Audited internally; external audit once funding is available. Start with small amounts.</small></div>`;
const ONE = (n) => [[n, 800, 98, 380]];
const TWO = (a, b) => [[a, 590, 176, 320], [b, 900, 76, 340]];
const ASSETS = [
  [HERE, 'screenshot-1-home.png', 1280, 800, 1, store('Your coins. Your keys.', 'OysBio Chain and every EVM network you add, in one wallet.', { n: 0, x: -150 }, ONE('home'))],
  [HERE, 'screenshot-2-approve.png', 1280, 800, 1, store('Know what you sign.', 'Every request waits for you and says in plain words what it can do, also when it asks for everything.', { n: 2, x: -60, o: .75 }, ONE('approve'))],
  [HERE, 'screenshot-3-send.png', 1280, 800, 1, store('Swap and bridge.', 'Swap on OysBio DeFi, or bridge between chains from the same screen. Each route shows what arrives and what it costs.', { n: 3, x: -190, o: .8 }, TWO('swap', 'bridge'))],
  [HERE, 'screenshot-4-accounts.png', 1280, 800, 1, store('Chat next to your coins.', 'On OysBio Chain, messages have their own tab on the home screen, with a count of what is new. Only you can open a private message.', { n: 1, x: -150, o: .8 }, ONE('chat'))],
  [HERE, 'screenshot-5-private.png', 1280, 800, 1, store('Private, if you want.', 'An optional trial, with a limit and not in every country. A private transfer to you shows on the home screen, and the proofs are made on your computer.', { n: 6, x: -60, o: .8 }, TWO('private-home', 'inbox'))],
  [HERE, 'promo-small-440x280.png', 440, 280, 1, `<div class="f" style="width:440px;height:280px;--x:30px;--y:30px;--lh:22px"><img class="rings" style="width:500px;height:280px;left:-40px;top:0" src="${ring(0)}"><img class="logo" src="${logo}"><div class="say" style="bottom:30px"><h1 style="font-size:40px">OysBio<br>Wallet</h1></div></div>`],
  // the wide tile of the store: no small print, it is shown reduced
  [HERE, 'promo-marquee-1400x560.png', 1400, 560, 1, `<div class="f" style="width:1400px;height:560px;--x:88px;--y:72px;--lh:38px"><img class="rings" style="width:1400px;height:784px;left:80px;top:-150px" src="${ring(4)}"><img class="logo" src="${logo}"><div class="say" style="bottom:76px;width:700px"><h1 style="font-size:92px">OysBio Wallet</h1><p style="font-size:29px;margin-top:22px;width:640px">Hold, send and bridge on every EVM chain.<br>Swap and chat on OysBio.<br>Your keys stay in your browser.</p></div><div class="s" style="left:930px;top:76px;width:380px"><img src="${shot('home')}"></div></div>`],
  ...(REPO ? [
    [path.join(REPO, '.github', 'assets'), 'oysbio-wallet-github-banner.png', 1280, 400, 2, `<div class="f" style="width:1280px;height:400px;--x:72px;--y:52px;--lh:34px"><img class="rings" style="width:1280px;height:717px;left:60px;top:-160px" src="${ring(4)}"><img class="logo" src="${logo}"><div class="say" style="bottom:56px;width:640px"><h1 style="font-size:66px">Your keys stay in your browser.</h1></div>${`<div class="s" style="left:868px;top:54px;width:330px"><img src="${shot('home')}"></div>`}</div>`],
    [path.join(REPO, '.github', 'assets'), 'oysbio-wallet-screens.png', 1280, 610, 2, `<div class="f" style="width:1280px;height:610px"><img class="rings" style="width:1280px;height:717px;left:-560px;top:-40px;opacity:.4" src="${ring(5)}">${['home', 'review', 'approve', 'accounts'].map((n, i) => `<div class="s" style="left:${36 + i * 306}px;top:${62 + (i % 2) * 30}px;width:290px"><img src="${shot(n)}"></div>`).join('')}</div>`],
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
