// The Android app's pages in Chrome, without a phone: the files of the APK (out/assets), the real Router.java in a Java process, and this
// script as the phone around it (WebViews, file store, windows). A chain in the memory and made-up sites; nothing of the internet.
//   node android/build-apk.mjs --www ; javac Router, Net and test/*.java into out/test (README.md) ; node android/test/web.test.mjs [folder for pictures]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyMessage, verifyTypedData, parseEther } from 'viem';
import { startChain } from '../../test/small-chain.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, '..', 'out'), WWW = path.join(OUT, 'assets', 'www'), SHOTS = process.argv[2];
const WALLET = 'https://oysbio-wallet.invalid', DAPP = 'https://dapp.example', EVIL = 'https://evil.example', RPC = 'https://chain.example', CHAIN_ID = 69789;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === '' ? '' : `: ${detail}`}`); };
const until = async (f, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end;) { const r = await f(); if (r) return r; await sleep(100); } return null; };
const CSP = [...fs.readFileSync(path.join(HERE, '..', 'java', 'bio', 'oys', 'wallet', 'Assets.java'), 'utf8').match(/CSP = ([^;]*(?:;[^;]*)*?'none'");/)[1].matchAll(/"([^"]*)"/g)].map((m) => m[1]).join('');
const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', woff2: 'font/woff2', wasm: 'application/wasm' };
const SIZES = [[360, 740], [412, 915]], BARS = 24 + 24 + 54; // the system's two bars and the app's own row

// ---- Chrome ----
const port = 9400 + Math.floor(Math.random() * 400), prof = fs.mkdtempSync(path.join(os.tmpdir(), 'oys-android-'));
const chrome = spawn(process.env.OYS_BROWSER || '/usr/bin/google-chrome', ['--headless=new', '--disable-gpu', `--remote-debugging-port=${port}`, `--user-data-dir=${prof}`, '--no-first-run', '--disable-site-isolation-trials',
  '--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests,IsolateOrigins,site-per-process', 'about:blank'], { stdio: 'ignore' });
const info = await until(() => fetch(`http://127.0.0.1:${port}/json/version`).then((r) => r.json()).catch(() => null));
const ws = new WebSocket(info.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
let ids = 0;
const wait = new Map(), views = new Map();
const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++ids; wait.set(id, { resolve, reject, method }); ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })); });
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id) { const w = wait.get(m.id); wait.delete(m.id); if (w) { if (m.error) w.reject(new Error(`${w.method}: ${m.error.message}`)); else w.resolve(m.result); } return; }
  const v = views.get(m.sessionId);
  if (v) v.on(m.method, m.params);
};
const errors = [], outside = [];
const SITE_HTML = `<!doctype html><title>dapp</title><p>dapp</p><iframe name="same" src="/frame"></iframe><iframe name="other" src="${EVIL}/frame"></iframe>`;

class View {
  static async open(role, url, start, context) {
    const v = new View();
    Object.assign(v, { role, contexts: new Map(), errors });
    v.target = (await cdp('Target.createTarget', { url: 'about:blank', ...(context ? { browserContextId: context } : {}) })).targetId;
    v.session = (await cdp('Target.attachToTarget', { targetId: v.target, flatten: true })).sessionId;
    views.set(v.session, v);
    for (const d of ['Runtime', 'Page', 'Log']) await v.cdp(`${d}.enable`);
    v.frame = (await v.cdp('Page.getFrameTree')).frameTree.frame.id;
    await v.cdp('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await v.cdp('Runtime.addBinding', { name: '__toNative' });
    await v.cdp('Page.addScriptToEvaluateOnNewDocument', { source: start });
    await v.size(...SIZES[0]);
    await v.cdp('Page.navigate', { url });
    return v;
  }
  cdp(m, p) { return cdp(m, p, this.session); }
  size(w, h) { return this.cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h - (this.role === 'approve' ? 48 : BARS), deviceScaleFactor: 2, mobile: true }); }
  async ev(expression, contextId) {
    const r = await this.cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true, ...(contextId ? { contextId } : {}) });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  on(method, p) {
    if (method === 'Runtime.executionContextCreated') this.contexts.set(p.context.id, { origin: p.context.origin, frame: p.context.auxData.frameId });
    if (method === 'Runtime.executionContextsCleared') this.contexts.clear();
    if (method === 'Runtime.bindingCalled') {
      const c = this.contexts.get(p.executionContextId);
      if (c) this.heard(p.payload, c.origin, c.frame === this.frame, `${this.session}|${p.executionContextId}`);
    }
    if (method === 'Runtime.exceptionThrown') errors.push(`${this.role}: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`);
    if (method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(`${this.role}: ${p.entry.text} ${p.entry.url || ''}`);
    if (method === 'Fetch.requestPaused') this.serve(p).catch(() => {});
  }
  async serve(p) {
    const u = new URL(p.request.url), give = (code, type, body, more = []) => this.cdp('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: code, responseHeaders: [{ name: 'content-type', value: type }, ...more], body: Buffer.from(body).toString('base64') });
    if (u.origin === WALLET && this.role !== 'site') {
      const f = path.join(WWW, u.pathname);
      if (!f.startsWith(WWW) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { errors.push(`404 ${u.pathname}`); return give(404, 'text/plain', ''); }
      const type = TYPES[path.extname(f).slice(1)] || 'application/octet-stream';
      return give(200, type, fs.readFileSync(f), type === 'text/html' ? [{ name: 'content-security-policy', value: CSP }] : []);
    }
    if (this.role === 'site' && [DAPP, EVIL].includes(u.origin)) return give(200, 'text/html', u.pathname === '/frame' ? '<!doctype html><p>frame' : u.origin === DAPP ? SITE_HTML : '<!doctype html><title>evil</title>');
    if (u.origin === RPC) { // the chain in the memory, answered as a node that every origin may ask
      const open = [{ name: 'access-control-allow-origin', value: '*' }, { name: 'access-control-allow-headers', value: 'content-type' }];
      if (p.request.method === 'OPTIONS') return give(204, 'text/plain', '', open);
      const a = await fetch(C.url, { method: 'POST', body: p.request.postData ?? Buffer.concat((p.request.postDataEntries || []).map((x) => Buffer.from(x.bytes, 'base64'))) });
      return give(200, 'application/json', await a.text(), open);
    }
    outside.push(`${this.role} ${p.request.url}`);
    return this.cdp('Fetch.failRequest', { requestId: p.requestId, errorReason: 'AddressUnreachable' });
  }
  heard(json, origin, main, port) {
    if (this.role === 'site') java({ do: 'site', tab: this.tab, port, origin, main, json });
    else if (main && origin === WALLET) java(this.role === 'core' ? { do: 'core', port, json } : { do: 'page', view: this.role, port, json });
  }
  async shot(name) { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); fs.writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from((await this.cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64')); }
  async close() { views.delete(this.session); await cdp('Target.closeTarget', { targetId: this.target }).catch(() => {}); }
}
// the object that addWebMessageListener puts into a page, with its rule for origins
const object = (name, only) => `(() => { const b = window.__toNative; if (${JSON.stringify(only)} !== '*' && location.origin !== ${JSON.stringify(only)}) return;
  const o = { onmessage: null, postMessage: (s) => b(String(s)) }; Object.defineProperty(window, ${JSON.stringify(name)}, { value: o, configurable: true });
  Object.defineProperty(window, '__fromNative', { value: (s) => { if (o.onmessage) o.onmessage({ data: s }); } }); Object.defineProperty(window, '__raw', { value: o }); })();\n`;
const PAGE_JS = fs.readFileSync(path.join(OUT, 'assets', 'page.js'), 'utf8');

// ---- the phone ----
let host = null, stored = {}, core, main, approval, site, opened = 0;
const seen = { copy: [], http: [], back: [], save: [], stores: 0 };
const java = (m) => { if (host) host.stdin.write(`${JSON.stringify(m)}\n`); };
let gotTab = null;
function startHost() {
  const h = spawn(process.env.JAVA || 'java', ['-Xmx256m', '-cp', [path.join(OUT, 'test'), path.join(OUT, 'test', 'json.jar')].join(path.delimiter), 'bio.oys.wallet.TestHost'], { stdio: ['pipe', 'pipe', 'inherit'] });
  host = h;
  readline.createInterface({ input: h.stdout }).on('line', (line) => {
    if (host !== h) return;
    const m = JSON.parse(line);
    if (m.port !== undefined) { const [s, c] = m.port.split('|'), v = views.get(s); if (v) v.ev(`window.__fromNative(${JSON.stringify(m.json)})`, Number(c)).catch(() => {}); return; }
    if (m.op === 'open') { opened++; View.open('approve', `${WALLET}/popup.html?approve=1`, object('oysNative', WALLET)).then((v) => { approval = v; }); }
    if (m.op === 'close') { const v = approval; approval = null; if (v) v.close(); }
    if (m.op === 'stored') { stored = m.all; seen.stores++; }
    if (m.op === 'copy') seen.copy.push(m);
    if (m.op === 'save') seen.save.push(m);
    if (m.op === 'back') seen.back.push(m.handled);
    if (m.op === 'tab' && gotTab) gotTab(m.id);
    if (m.op === 'http') {
      seen.http.push(m.q);
      const prices = m.q.url.endsWith('/api/prices');
      java({ do: 'answer', id: m.id, ...(prices ? { r: { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"source":"test","assets":{},"fiat":{}}').toString('base64') } } : { error: 'The server could not be reached.' }) });
    }
  });
  java({ do: 'store', all: stored });
}
async function startApp() {
  startHost();
  core = await View.open('core', `${WALLET}/core.html`, object('oysNative', WALLET));
  main = await View.open('main', `${WALLET}/popup.html?in=panel`, object('oysNative', WALLET));
}
async function stopApp() { const h = host; host = null; for (const v of [approval, site, main, core]) if (v) await v.close(); approval = site = main = core = null; h.kill(); }
const sites = (await cdp('Target.createBrowserContext')).browserContextId; // the profile of the browser
async function openSite(url) {
  const id = await new Promise((r) => { gotTab = r; java({ do: 'openTab' }); });
  if (site) await site.close();
  site = await View.open('site', 'about:blank', object('oysPage', '*') + PAGE_JS, sites);
  site.tab = id;
  await site.cdp('Page.navigate', { url });
  await until(() => site.ev('document.readyState === "complete" && !!window.oysbio').catch(() => false));
}
const screen = (v = main) => v.ev('document.getElementById("app").dataset.screen').catch(() => '');
const on = (name, v = main) => until(async () => (await screen(v)) === name);
const click = (sel, v = main) => v.ev(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) throw new Error('not there: ' + ${JSON.stringify(sel)}); e.click(); return true; })()`);
const call = (action, args = {}) => main.ev(`chrome.runtime.sendMessage({ type: 'oys-ui', action: ${JSON.stringify(action)}, args: ${JSON.stringify(args)} })`);
const back = async () => { const n = seen.back.length; java({ do: 'back', id: n + 1 }); await until(() => seen.back.length > n, 3000); return seen.back[n]; };
const ask = (method, params = []) => site.ev(`window.oysbio.request({ method: ${JSON.stringify(method)}, params: ${JSON.stringify(params)} }).then((r) => ({ r }), (e) => ({ code: e.code, m: e.message }))`);
const start = (name, method, params = []) => site.ev(`(window[${JSON.stringify(name)}] = window.oysbio.request({ method: ${JSON.stringify(method)}, params: ${JSON.stringify(params)} }).then((r) => ({ r }), (e) => ({ code: e.code, m: e.message })), 1)`);
const result = (name) => site.ev(`window[${JSON.stringify(name)}]`);
// the person in front of the approval screen: waits until the button may be pressed, then presses it
async function press(yes) {
  const v = await until(() => approval);
  await on('approve', v);
  const sel = `[data-approve="${yes ? 1 : 0}"]`;
  const ok = await until(() => v.ev(`(() => { const b = document.querySelector('${sel}'); return !!b && !b.disabled; })()`).catch(() => false));
  if (!ok) throw new Error(`no button ${sel}: ${await v.ev('document.getElementById("app").innerText')}`);
  await sleep(1100);
  await click(sel, v);
}
const closed = () => until(() => !approval);
// what does not fit: wider than the window, or an app that does not fill it
const fits = (v) => v.ev(`(() => { const a = document.getElementById('app').getBoundingClientRect(), d = document.documentElement; const out = [...document.querySelectorAll('#app *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1) && !e.closest('.sky, #stage, svg') && getComputedStyle(e).position !== 'absolute'; }).slice(0, 3).map((e) => e.tagName + '.' + e.className); return { ok: d.scrollWidth <= innerWidth && Math.abs(a.width - innerWidth) < 1 && Math.abs(a.height - innerHeight) < 1 && !out.length, w: a.width, h: a.height, iw: innerWidth, ih: innerHeight, out }; })()`);
async function layout(name, v = main) { for (const [w, h] of SIZES) { await v.size(w, h); await sleep(350); const f = await fits(v); check(`${name} fits ${w}x${h}`, f.ok, f.ok ? '' : JSON.stringify(f)); await v.shot(`${name}-${w}`); } await v.size(...SIZES[0]); }

const C = await startChain({ accounts: 1, chainId: CHAIN_ID });
try {
  await startApp();
  check('the first screen is Welcome', await on('welcome'));
  await layout('welcome');
  await click('[data-view="create"]'); await on('create');
  await layout('create');
  check('Back on Create goes to Welcome', (await back()) === true && !!(await on('welcome')));
  check('Back on Welcome is left to the app', (await back()) === false);
  await click('[data-view="create"]'); await on('create');
  await main.ev(`(() => { document.getElementById('pw').value = 'android-e2e-1'; document.getElementById('pw2').value = 'android-e2e-1'; document.querySelector('form').requestSubmit(); })()`);
  check('the recovery words are shown', await on('backup'));
  await main.shot('backup-360');
  check('Back does not skip the recovery words', (await back()) === false && (await screen()) === 'backup');
  const words = await main.ev(`[...document.querySelectorAll('.words li')].map((e) => e.textContent.trim())`);
  await click('[data-act="backup-done"]');
  await until(async () => (await screen()) !== 'backup');
  if ((await screen()) !== 'home') { await layout('name'); check('Back skips the name', await back()); }
  check('a new wallet opens its home screen', await on('home'));
  await sleep(800);
  await layout('home');
  let st = await call('state');
  const A = st.accounts[0].address;
  check('the wallet is open with one account', st.unlocked && st.accounts.length === 1 && /^0x/.test(A), A);
  const disk = JSON.stringify(stored);
  check('the phone keeps the box and no word of the phrase', !!stored.box && words.length === 12 && !/mnemonic/i.test(disk) && !words.some((w) => new RegExp(`\\b${w}\\b`).test(disk)), `${Object.keys(stored).join(', ')}; ${words.length} words looked for`);
  const peek = await main.ev(`(async () => ({ local: typeof chrome.storage.local, all: await chrome.storage.session.get(['vault', 'keyRaw', 'pending', 'stageSeen']), set: await chrome.storage.session.set({ vault: 1 }).then(() => chrome.storage.session.get('vault')) }))()`);
  check('a page of the wallet cannot read the open vault or the box', peek.local === 'undefined' && !Object.keys(peek.all).some((k) => k !== 'stageSeen') && !Object.keys(peek.set).length, JSON.stringify(peek));
  check('and the vault is still open after a page tried to write it', (await call('state')).unlocked);
  check('the five hosts are asked through the app', seen.http.length > 0 && seen.http.every((q) => /^https:\/\/(rpc|testnet-rpc|explorer|explorer-testnet|email)\.oys\.bio\//.test(q.url)), `${seen.http.length} requests`);
  for (const view of ['settings', 'accounts', 'receive', 'send', 'swap', 'bridge', 'pay', 'addWallet', 'networks', 'private']) {
    if (view === 'private') break;
    await main.ev(`(() => { const b = document.createElement('button'); b.dataset.act = 'go'; b.dataset.view = ${JSON.stringify(view)}; document.getElementById('app').append(b); b.click(); b.remove(); })()`);
    await until(async () => (await screen()) === view, 4000);
    await sleep(300);
    const at = await screen();
    await layout(view === at ? view : `${view} (${at})`);
    let ok = true;
    for (let i = 0; i < 4 && (await screen()) !== 'home'; i++) { ok = (await back()) && ok; await sleep(250); }
    check(`Back from ${view} comes home`, ok && (await screen()) === 'home');
  }

  // the local chain
  const added = await call('addNetwork', { name: 'Local test chain', rpc: RPC, chainId: String(CHAIN_ID), symbol: 'OYS' });
  check('the local chain is added', !!(added && added.network), added && added.error);
  await call('setNetwork', { key: added.network.key });
  const fund = await C.wallets[0].sendTransaction({ to: A, value: parseEther('5') });
  await C.pub.waitForTransactionReceipt({ hash: fund });

  // sending in the wallet itself
  await main.ev('location.reload()'); await sleep(300); await on('home');
  await main.ev(`(() => { const b = document.createElement('button'); b.dataset.act = 'go'; b.dataset.view = 'send'; document.getElementById('app').append(b); b.click(); b.remove(); })()`);
  await on('send'); await until(() => main.ev('!!document.querySelector(\'form[data-form="send"] [name="amount"]\')'));
  const TO = '0x00000000000000000000000000000000000beef1';
  await main.ev(`(() => { const f = document.querySelector('form[data-form="send"]'); f.querySelector('[name="to"]').value = '${TO}'; f.querySelector('[name="amount"]').value = '0.5'; f.requestSubmit(); })()`);
  await until(() => main.ev('/Network fee|fee/i.test(document.getElementById("app").innerText) && /0\\.5/.test(document.getElementById("app").innerText) && !document.querySelector("[name=amount]:not([type=hidden])")').catch(() => false), 8000);
  await sleep(1200);
  await main.shot('send-review-360');
  await main.ev('document.querySelector(\'form[data-form="send"]\')?.requestSubmit()');
  const paid = await until(async () => (await C.pub.getBalance({ address: TO })) === parseEther('0.5'), 12000);
  check('0.5 OYS sent from the Send screen arrive on the chain', paid, paid ? '' : await main.ev('document.getElementById("app").innerText'));

  // a site
  await openSite(`${DAPP}/`);
  check('the site finds the provider, and nothing of the app', await site.ev('!!window.oysbio && window.oysbio.isOysBio && window.ethereum === window.oysbio && !("oysPage" in window) && !("oysNative" in window) && !(window.chrome && window.chrome.storage)'));
  check('it is announced (EIP-6963)', await site.ev(`new Promise((r) => { addEventListener('eip6963:announceProvider', (e) => r(e.detail.info.rdns)); dispatchEvent(new Event('eip6963:requestProvider')); })`) === 'bio.oys.wallet');
  check('the site reads the chain id', (await ask('eth_chainId')).r === `0x${CHAIN_ID.toString(16)}`);
  check('no account before connecting', ((await ask('eth_accounts')).r || []).length === 0);
  check('signing before connecting is refused', (await ask('personal_sign', ['0x6869', A])).code === 4100);
  await start('a', 'eth_requestAccounts');
  await until(() => approval); await on('approve', approval); await layout('connect', approval);
  check('the request names the site as the WebView sees it', (await approval.ev('document.getElementById("app").innerText')).includes('dapp.example'));
  java({ do: 'closeWindow' });
  check('Back on the request rejects it (4001)', (await result('a')).code === 4001 && !!(await closed()));
  await start('a', 'eth_requestAccounts'); await press(true);
  check('an approved connection gives account A', ((await result('a')).r || [])[0] === A && !!(await closed()));
  await start('s', 'personal_sign', ['0x68656c6c6f20616e64726f6964', A]);
  await until(() => approval); await on('approve', approval); await layout('sign', approval);
  await press(true);
  const sig = (await result('s')).r;
  check('a message is signed by A', !!sig && (await verifyMessage({ address: A, message: 'hello android', signature: sig })));
  await closed();
  const typed = { domain: { name: 'Local', version: '1', chainId: CHAIN_ID }, types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }], Note: [{ name: 'text', type: 'string' }] }, primaryType: 'Note', message: { text: 'android' } };
  await start('t', 'eth_signTypedData_v4', [A, JSON.stringify(typed)]); await press(true);
  const { EIP712Domain, ...types } = typed.types, tsig = (await result('t')).r;
  check('typed data is signed by A', !!tsig && (await verifyTypedData({ address: A, domain: typed.domain, types, primaryType: 'Note', message: typed.message, signature: tsig })));
  await closed();
  await start('n', 'personal_sign', ['0x6e6f', A]); await press(false);
  check('a rejected message returns 4001', (await result('n')).code === 4001);
  await closed();
  await start('x', 'eth_sendTransaction', [{ from: A, to: '0x000000000000000000000000000000000000dEaD', value: '0x2a' }]);
  await until(() => approval); await on('approve', approval); await layout('transaction', approval);
  await press(true);
  const tx = (await result('x')).r, rc = tx ? await C.pub.waitForTransactionReceipt({ hash: tx }) : null;
  check('an approved transaction is on the chain', !!rc && rc.status === 'success' && (await C.pub.getBalance({ address: '0x000000000000000000000000000000000000dEaD' })) === 42n, tx || JSON.stringify(await result('x')));
  await closed();

  // two requests, one right after the other
  const was = opened;
  await site.ev(`(window.one = window.oysbio.request({ method: 'personal_sign', params: ['0x6f6e65', '${A}'] }).then((r) => ({ r }), (e) => ({ code: e.code })), window.two = window.oysbio.request({ method: 'personal_sign', params: ['0x74776f', '${A}'] }).then((r) => ({ r }), (e) => ({ code: e.code })), 1)`);
  await press(true); await sleep(1500); await press(true);
  const [one, two] = [(await result('one')).r, (await result('two')).r];
  check('two requests at once: both answered, each with its own signature, in one window', !!one && !!two && (await verifyMessage({ address: A, message: 'one', signature: one })) && (await verifyMessage({ address: A, message: 'two', signature: two })) && opened === was + 1, `${opened - was} window`);
  await closed();
  await start('r', 'personal_sign', ['0x7468726565', A]); await press(true);
  check('a request right after the window closed opens a new one', !!(await result('r')).r);
  await closed();

  // frames and another origin
  const frames = [...site.contexts.entries()].filter(([, c]) => c.frame !== site.frame);
  check('the page has its two frames', frames.length === 2, frames.map(([, c]) => c.origin).join(', '));
  for (const [id, c] of frames) {
    const got = await site.ev(`(async () => { const out = { provider: !!(window.oysbio || window.ethereum), port: 'oysPage' in window }; const heard = []; window.__raw.onmessage = (e) => heard.push(e.data); window.__raw.postMessage('{"hello":1}'); window.__raw.postMessage(JSON.stringify({ n: 1, id: 'x', method: 'eth_accounts' })); await new Promise((r) => setTimeout(r, 700)); return { ...out, heard: heard.length }; })()`, id);
    check(`a frame of ${c.origin} gets no provider and no answer`, !got.provider && !got.port && got.heard === 0, JSON.stringify(got));
  }
  check('the page above still works', ((await ask('eth_accounts')).r || [])[0] === A);
  // the page writes to the wallet as if it were the wallet
  const forged = await site.ev(`(async () => { const heard = [], was = window.__raw.onmessage; window.__raw.onmessage = (e) => heard.push(JSON.parse(e.data)); for (const m of [{ t: 'send', n: 1, msg: { type: 'oys-ui', action: 'state' } }, { t: 'session', n: 2, op: 'get', arg: 'vault' }, { t: 'http', n: 3, url: 'https://rpc.oys.bio/' }, { n: 4, id: 'x', method: 'eth_accounts', sender: { url: '${WALLET}/popup.html' } }]) window.__raw.postMessage(JSON.stringify(m)); await new Promise((r) => setTimeout(r, 700)); window.__raw.onmessage = was; return heard.length; })()`);
  check('a site that writes the wallet\'s own messages gets nothing', forged === 0, String(forged));
  // the page leaves while its request waits
  await start('w', 'personal_sign', ['0x77616974', A]);
  await until(() => approval); await on('approve', approval);
  await site.cdp('Page.navigate', { url: `${EVIL}/` });
  await until(() => site.ev('location.origin === "https://evil.example" && !!window.oysbio').catch(() => false));
  check('the request of a page that left is dropped and its window closes', !!(await closed()) && !(await call('state')).pending.length);
  check('the other origin sees no account', ((await ask('eth_accounts')).r || []).length === 0);
  check('and cannot ask for a signature', (await ask('personal_sign', ['0x6869', A])).code === 4100);
  check('the wallet knows only the first site', JSON.stringify((await call('state')).sites).includes('dapp.example') && !JSON.stringify((await call('state')).sites).includes('evil.example'));
  await openSite(`${DAPP}/`);
  check('back on the first site it is still connected', ((await ask('eth_accounts')).r || [])[0] === A);

  // the other pages of the wallet
  await main.ev('navigator.clipboard.writeText("abandon abandon about")'); await main.ev(`navigator.clipboard.writeText(${JSON.stringify(A)})`);
  check('copied words are marked as a secret, an address is not', seen.copy.length === 2 && seen.copy[0].secret === true && seen.copy[1].secret === false);
  for (const view of ['private', 'chat']) {
    await main.ev(`location.assign('app.html?view=${view}&net=mainnet&in=panel')`);
    await until(() => main.ev('!!document.querySelector(\'[data-test="iw-top"]\')').catch(() => false));
    await sleep(900);
    await layout(view);
    check(`Back from ${view} comes to the wallet`, (await back()) === true && !!(await on('home')));
  }
  await main.ev(`location.assign('popup.html?view=payScan&in=panel')`); await sleep(1200);
  await layout('scanner');
  await main.ev('location.assign("popup.html?in=panel")'); await on('home');

  // locked: with the button, and when the app starts again
  await call('lock');
  check('locking shows Unlock', await on('unlock'));
  await layout('unlock');
  check('a locked wallet gives a site no account', ((await ask('eth_accounts')).r || []).length === 0);
  await main.ev(`(() => { const p = document.querySelector('input[type="password"]'); p.value = 'android-e2e-1'; p.form.requestSubmit(); })()`);
  check('the password opens it again', await on('home'));
  await stopApp();
  await startApp();
  check('after the app ended the wallet starts locked', await on('unlock'));
  check('with its account and site still there', (await call('state')).hasWallet === true && !(await call('state')).unlocked);
  await main.ev(`(() => { const p = document.querySelector('input[type="password"]'); p.value = 'android-e2e-1'; p.form.requestSubmit(); })()`);
  check('the same password opens the same account', !!(await on('home')) && (await call('state')).accounts[0].address === A);
  // the lock time has passed while the app was away
  await call('setAutoLock', { minutes: 1 });
  await core.ev('(() => { const t = Date.now; Date.now = () => t() + 3 * 60000; })()');
  java({ do: 'wake' });
  check('coming back after the lock time locks the wallet at once', await on('unlock'));

  check('no page asked anything of the internet by itself', outside.every((u) => u.startsWith('core ')), outside.slice(0, 5).join(' | '));
  const bad = errors.filter((e) => !/net::ERR_(ADDRESS_UNREACHABLE|FAILED)|favicon\.ico/.test(e));
  check('no script error and no missing file', bad.length === 0, bad.slice(0, 6).join(' || '));
} catch (e) {
  check('the run', false, e.stack || e.message);
  if (main) await main.shot('stopped').catch(() => {});
} finally {
  if (host) host.kill();
  chrome.kill();
  await C.stop();
  await sleep(500);
  try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  console.log(`\n${results.length} checks: ${results.filter(Boolean).length} passed, ${results.filter((x) => !x).length} failed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
