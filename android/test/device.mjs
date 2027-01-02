// The app on a running Android (emulator or phone, over adb): real WebView, real touch, real network. A new test wallet without funds is made each time.
//   node android/build-apk.mjs --device-test --sign <keystore> <alias> <password file>     the variant that this script can look into
//   node android/build-apk.mjs --sign <the same>                                           the app itself, for the part "release"
//   node android/test/device.mjs <folder for pictures> start create site lock camera release     (or: old, on an Android with an old WebView)
// It removes the app and its data first: never run it on a phone with a wallet that somebody uses.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), OUT = path.join(HERE, '..', 'out'), PKG = 'bio.oys.wallet', PW = 'Emulator-test-91', PORT = 9333;
const version = JSON.parse(fs.readFileSync(path.join(HERE, '..', '..', 'src', 'manifest.json'), 'utf8')).version;
const APP = path.join(OUT, `oysbio-wallet-${version}-device-test.apk`), RELEASE = path.join(OUT, `oysbio-wallet-${version}.apk`);
const [SHOTS, ...wanted] = process.argv.slice(2);
const adb = (...a) => execFileSync('adb', a, { timeout: a[0] === 'install' ? 110000 : 40000, maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] }), sh = (c) => adb('shell', c).toString().trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CI = !!process.env.GITHUB_ACTIONS, level = process.env.DEVICE || 'device', results = [], notes = [];
const say = (...a) => { const t = a.join(' '); notes.push(t); console.log(t); };
const check = (name, ok, detail = '') => { results.push(!!ok); say(ok ? 'PASS' : 'FAIL', name, detail === '' ? '' : `: ${detail}`); return !!ok; };
const shot = (n) => fs.writeFileSync(path.join(SHOTS, `${n}.png`), adb('exec-out', 'screencap', '-p'));
const until = async (f, ms = 60000, step = 500) => { for (const end = Date.now() + ms; Date.now() < end;) { try { const r = await f(); if (r) return r; } catch { /* not yet */ } await sleep(step); } return null; };

// ---- the pages, through the WebView's debug door (only the test variant has one) ----
async function pages() {
  const pid = sh(`pidof ${PKG}`).split(' ')[0];
  adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
  return (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(15000) })).json();
}
async function page(what, match) {
  const p = await until(async () => (await pages()).find((x) => match(x.url, x.id)), 60000, 1000);
  if (!p) throw new Error(`no page: ${what}`);
  const ws = new WebSocket(p.webSocketDebuggerUrl), wait = new Map();
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('the debug door is closed')); });
  let id = 0;
  ws.onmessage = (e) => { const m = JSON.parse(e.data); wait.get(m.id)?.(m); wait.delete(m.id); };
  return {
    url: p.url, id: p.id, close: () => ws.close(),
    ev: (expression) => new Promise((resolve, reject) => {
      const i = ++id, from = Date.now(), t = setTimeout(() => { let load = 'unknown, the device is gone'; try { load = sh('cat /proc/loadavg'); } catch { /* it does not answer either */ } reject(new Error(`no answer in 90 s, load ${load}: ${expression.slice(0, 80)}`)); }, 90000);
      wait.set(i, (m) => { clearTimeout(t); if (Date.now() - from > 10000) say('SLOW', `an answer of the page took ${Math.round((Date.now() - from) / 1000)} s`); if (m.error || m.result.exceptionDetails) reject(new Error(JSON.stringify(m.error || m.result.exceptionDetails.exception?.description).slice(0, 400))); else resolve(m.result.result.value); });
      ws.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
    }),
  };
}
const main = () => page('the wallet', (u) => u.includes('/popup.html?in=panel'));
const screen = (p) => p.ev(`document.getElementById('app')?.dataset.screen || ''`);
const go = (p, view) => p.ev(`(()=>{const b=document.createElement('button');b.dataset.act='go';b.dataset.view='${view}';document.getElementById('app').append(b);b.click();b.remove()})()`);
const fits = async (p, n) => { const [a, b] = await p.ev('[innerWidth, document.documentElement.scrollWidth]'); check(`${n}: nothing is wider than the screen`, b <= a, `${b} of ${a}`); };
const crash = (n) => { const l = adb('logcat', '-d', '-b', 'crash').toString().trim(); check(`${n}: no crash in the log`, !l.includes(PKG), l.includes(PKG) ? l.slice(0, 1500) : ''); };
const look = () => { // refused while something on the screen moves, for example the keyboard
  for (let i = 0; ; i++) { try { sh('rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml'); return sh('cat /sdcard/u.xml'); } catch (e) { if (i === 5) throw e; sh('sleep 2'); } }
};
// another app of a fresh Android (its launcher, for example) may hang and lay a message over the wallet: answer "Wait". A message about the wallet itself stays and fails the test
const dump = () => {
  for (let i = 0; ; i++) {
    const x = look(), who = x.match(/text="([^"]*) (?:isn|is not)[^"]*responding"/)?.[1], m = x.match(/text="Wait"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (!who || !m || /oys/i.test(who) || i === 5) return x;
    say('NOTE', `${who} of this Android hangs, answered Wait`);
    sh(`input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}; sleep 3`);
  }
};
const tapRow = (name) => { const m = dump().match(new RegExp(`content-desc="${name}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`)); if (!m) throw new Error(`no "${name}" on the screen`); sh(`input tap ${(+m[1] + +m[3]) >> 1} ${(+m[2] + +m[4]) >> 1}`); };
const unlock = (p) => p.ev(`(()=>{const i=document.querySelector('input[type=password]');i.value='${PW}';i.dispatchEvent(new Event('input',{bubbles:true}));i.form.requestSubmit()})()`);
const open = () => sh(`am start -W -n ${PKG}/.MainActivity`);
const fresh = (apk) => { try { adb('uninstall', PKG); } catch { /* not there */ } adb('logcat', '-b', 'all', '-c'); adb('install', '-t', apk); open(); };
// the place of an element on the glass: the box of the WebView on the screen and the element's box in the page
const place = async (p, css) => {
  const [x, y, d] = await p.ev(`(()=>{const e=document.querySelector(${JSON.stringify(css)});e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,devicePixelRatio]})()`);
  const boxes = [...dump().matchAll(/class="android\.webkit\.WebView"[^>]*bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].map((m) => m.slice(1).map(Number)).filter((b) => b[2] - b[0] > 300 && b[3] - b[1] > 300);
  if (!boxes.length) throw new Error('the WebView is not on the screen');
  return [Math.round(boxes[0][0] + x * d), Math.round(boxes[0][1] + y * d)];
};
// the middle of a button, as the system itself sees it on the glass
const button = (label) => { const m = [...dump().matchAll(/<node [^>]*>/g)].map((x) => x[0]).filter((x) => x.includes(`text="${label}"`) && x.includes('class="android.widget.Button"')).pop()?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/); return m && [(+m[1] + +m[3]) >> 1, (+m[2] + +m[4]) >> 1]; };
// how far the buttons at the end of the page lie over a field; below zero is free room
const over = (p, f) => p.ev(`(()=>{const r=document.querySelector('.pad > .row:last-child')?.getBoundingClientRect(),q=document.querySelector('#${f}').getBoundingClientRect();return r?Math.round(Math.min(r.bottom,q.bottom)-Math.max(r.top,q.top)):-1})()`);

const parts = {
  async start() {
    fresh(APP);
    const p = await main(), s = await until(async () => (await screen(p)) === 'welcome' && 'welcome', 60000);
    check('the app starts and shows the wallet', s === 'welcome', s || await screen(p));
    say('WebView', (await p.ev('navigator.userAgent')).match(/Chrome\/[\d.]+/)?.[0], 'size', await p.ev('[innerWidth, innerHeight, devicePixelRatio].join()'));
    await fits(p, 'welcome'); await sleep(1500);
    const box = (x, re) => x.match(new RegExp(`${re}[^>]*bounds="\\[(\\d+),\\d+\\]\\[(\\d+),`))?.slice(1).map(Number), x = dump();
    for (const t of ['Wallet', 'Browser']) {
      const tab = box(x, `content-desc="${t}"`), word = box(x.slice(x.indexOf(`content-desc="${t}"`)), `text="${t}"[^>]*class="android.widget.TextView"`);
      check(`the word ${t} stands under its icon`, tab && word && Math.abs(tab[0] + tab[1] - word[0] - word[1]) <= 6 && word[1] - word[0] < (tab[1] - tab[0]) / 2, `word ${word}, tab ${tab}`);
    }
    shot('01-welcome'); crash('start');
  },
  async create() {
    const p = await main();
    await p.ev(`document.querySelector('[data-view="create"]').click()`);
    await until(() => p.ev(`!!document.querySelector('#pw')`));
    for (const f of ['pw', 'pw2']) { // real touch, the phone's own keyboard
      await sleep(1000);
      const [x, y] = await place(p, `#${f}`);
      sh(`input tap ${x} ${y}`);
      check(`a touch reaches the field ${f}`, await until(() => p.ev(`document.activeElement?.id === '${f}'`), 15000), `${x},${y}`);
      // the first keyboard of a fresh Android takes its time, and keys sent before it is there are lost: type when it is open, as a person does
      check(`the keyboard opens for ${f}`, await until(() => /mInputShown=true/.test(sh('dumpsys input_method | grep mInputShown || true')), 60000)); await sleep(1500);
      sh(`input text '${PW}'`);
      check(`typing reaches the field ${f}`, await until(() => p.ev(`document.querySelector('#${f}').value === '${PW}'`), 15000));
      await sleep(2000); shot(f === 'pw' ? '02-keyboard' : '02-keyboard-second');
      // the buttons at the end of the page stay in view, but never over the field that is typed in
      const o = await over(p, f);
      check(`the buttons do not lie over the field ${f}`, o <= 0, `${o} px, page ${await p.ev('innerHeight')} px high`);
      if (f === 'pw') {
        const [h, b] = await p.ev(`[innerHeight, Math.round(document.querySelector('#pw').getBoundingClientRect().bottom)]`);
        check('the keyboard does not cover the field', b <= h, `${b} of ${h}, keyboard ${/mInputShown=true/.test(sh('dumpsys input_method | grep mInputShown || true')) ? 'open' : 'not open'}`);
        // the key of the keyboard that goes to the next field: nobody scrolls the page by hand here
        for (let n = 0; n < 4 && !(await p.ev("document.activeElement?.id === 'pw2'")); n++) { sh('input keyevent 61'); await sleep(700); }
        await sleep(1000); shot('02-keyboard-next');
        const next = await over(p, 'pw2'), low = await p.ev("Math.round(document.querySelector('#pw2').getBoundingClientRect().bottom)");
        check('the next field is free as well, without scrolling', await p.ev("document.activeElement?.id === 'pw2'") && next <= 0 && low <= h, `${next} px under the buttons, ends at ${low} of ${h}`);
      }
    }
    await p.ev(`document.querySelector('form').requestSubmit()`);
    check('the recovery phrase is shown', await until(() => p.ev(`!!document.querySelector('[data-act="backup-done"]')`), 60000));
    await fits(p, 'recovery phrase'); await sleep(1000); shot('03-recovery-phrase');
    await p.ev(`document.querySelector('[data-act="backup-done"]').click()`);
    const home = await until(async () => { await p.ev(`document.querySelector('[data-act="name-skip"]')?.click()`); return (await screen(p)) === 'home'; }, 45000, 1000);
    check('a wallet is made', home, await screen(p));
    const bal = await until(() => p.ev(`(document.body.innerText.match(/\\b0(\\.0+)?\\s*OYS/) || [''])[0]`), 45000);
    check('the balance comes from the real network', bal, (bal || (await p.ev('document.body.innerText')).slice(0, 300)).replace(/\s+/g, ' '));
    await fits(p, 'home'); await sleep(1500); shot('04-home'); crash('create');
  },
  async site() {
    tapRow('Browser'); await sleep(1500); shot('05-browser');
    tapRow('Address of a site'); await sleep(1000); sh(`input text 'example.com'`); sh('input keyevent 66');
    const s = await page('the site', (u) => u.startsWith('https://example.com'));
    const seen = `[typeof window.oysbio?.request, typeof window.oysPage, typeof window.oysNative, typeof window.chrome?.storage].join()`;
    await until(() => s.ev(`typeof window.oysbio?.request === 'function' && document.readyState === 'complete'`), 30000);
    check('a site opens and sees the wallet, and nothing of the app', (await s.ev(seen)) === 'function,undefined,undefined,undefined', await s.ev(seen)); await sleep(1000); shot('06-site');
    await s.ev(`window.__r=null;window.oysbio.request({method:'eth_requestAccounts'}).then(async(a)=>{window.__a=a[0];window.__r=await window.oysbio.request({method:'personal_sign',params:['0x6869',a[0]]})}).catch((e)=>{window.__r='error '+e.message});1`);
    // the same window may show the second request, so it is known by its words
    for (const [n, words] of [['connect', /Connect to this site/], ['sign', /\bsign/i]]) {
      let a = null;
      const txt = await until(async () => { a?.close(); a = await page(n, (u) => u.includes('approve=1')); const t = await a.ev('document.body.innerText'); return /example\.com/.test(t) && words.test(t) && !(n === 'sign' && /Connect to this site/.test(t)) && t; }, 45000, 1000);
      check(`${n}: the request names the site`, txt, String(txt || (a && await a.ev('document.body.innerText').catch(() => ''))).replace(/\s+/g, ' ').slice(0, 220));
      await sleep(1500); shot(`07-${n}`);
      // one real touch, as a person does it, and the site has its answer
      const label = await until(() => a.ev(`document.querySelector('[data-hold="1"]:not(:disabled)')?.innerText.trim() || ''`), 20000);
      const focus = await a.ev('document.hasFocus()'), at = await until(() => button(label), 20000), done = () => s.ev(n === 'connect' ? '!!window.__a' : '!!window.__r');
      if (!at) throw new Error(`no button "${label}" on the screen`);
      const tap = () => sh(`input tap ${at[0]} ${at[1]}`);
      tap();
      const first = await until(done, 12000);
      check(`${n}: one touch on the button is enough`, first, `${label} at ${at}, the page had the focus: ${focus}`);
      if (!first) { tap(); check(`${n}: the second touch works`, await until(done, 12000)); }
      a.close(); await sleep(1500);
    }
    const r = await until(() => s.ev('window.__r'), 45000);
    check('the site gets the address and a signature', /^0x[0-9a-f]{130}$/.test(r), String(r).slice(0, 60));
    await sleep(1000); shot('08-site-after');
    // each asked in the moment the one before is answered, while its window still closes
    await s.ev(`window.__n=0;window.__e='';(async()=>{for(let i=0;i<8;i++){await window.oysbio.request({method:'personal_sign',params:['0x6869'+i+i,window.__a]});window.__n++}})().catch((e)=>{window.__e=e.message});1`);
    for (const end = Date.now() + 90000; Date.now() < end && (await s.ev('window.__n')) < 8 && !(await s.ev('window.__e'));) {
      try { const a = await page('a request', (u) => u.includes('approve=1')); try { await a.ev(`(()=>{const b=document.querySelector('[data-hold="1"]:not(:disabled)');if(b)b.click()})()`); } finally { a.close(); } } catch { /* between two windows */ }
      await sleep(300);
    }
    check('eight requests in a row are all shown and signed', (await s.ev('window.__n')) === 8, `${await s.ev('window.__n')} of 8 ${await s.ev('window.__e')}`);
    s.close(); sh('input keyevent 4'); await sleep(1500); check('the Back button keeps the app in order', sh(`pidof ${PKG}`)); shot('09-after-back'); crash('site');
  },
  async lock() {
    sh(`am force-stop ${PKG}`); open();
    const p = await main();
    check('started again, the wallet is locked', await until(async () => (await screen(p)) === 'unlock', 45000), await screen(p)); await sleep(1000); shot('10-unlock');
    await unlock(p);
    check('the password opens it', await until(async () => (await screen(p)) === 'home', 45000), await screen(p));
    for (const [v, n] of [['send', '11-send'], ['receive', '12-receive'], ['settings', '13-settings']]) {
      await go(p, v);
      check(`${v} opens`, await until(async () => (await screen(p)) === v, 15000), await screen(p));
      await sleep(1200); shot(n); await fits(p, v);
      sh('input keyevent 4'); check(`Back leaves ${v}`, await until(async () => (await screen(p)) === 'home', 15000), await screen(p));
    }
    crash('lock');
  },
  async camera() {
    sh(`pm grant ${PKG} android.permission.CAMERA`);
    const p = await main();
    await go(p, 'pay'); await sleep(2000); shot('14-pay');
    const pressed = await p.ev(`(()=>{const e=document.querySelector('[data-view="payScan"], a[href*="view=payScan"]');if(e)e.click();return e?e.innerText.trim()||e.ariaLabel:''})()`);
    const v = await until(async () => { for (const x of (await pages()).filter((q) => q.url.startsWith('https://oysbio-wallet.invalid'))) { const q = await page('scanner', (u) => u === x.url); const r = await q.ev(`(()=>{const v=document.querySelector('video');return v&&v.videoWidth?v.videoWidth+'x'+v.videoHeight:''})()`); q.close(); if (r) return r; } return null; }, 40000, 1500);
    check('the scanner gets the camera picture', v, `${pressed || 'no scan button'} ${v || ''}`); shot('15-scanner'); crash('camera');
  },
  // the app as people get it, over the test variant: an update that keeps the wallet, not debuggable, and no pictures of the screen. The images of the
  // emulator open the debug door of every WebView; a phone does so only for a debuggable app.
  async release() {
    adb('install', '-r', RELEASE); adb('logcat', '-b', 'all', '-c'); open();
    const info = sh(`dumpsys package ${PKG}`), flags = info.match(/\bflags=\[([^\]]*)\]/)?.[1].trim() || '';
    check('the real app is not debuggable and not in backups', flags && !/DEBUGGABLE|ALLOW_BACKUP/.test(flags), flags);
    say('version', info.match(/versionCode=\d+/)?.[0], info.match(/versionName=\S+/)?.[0], 'permissions', [...new Set([...info.matchAll(/android\.permission\.\w+/g)].map((m) => m[0]))].join(' '));
    const p = await main();
    check('after the update the wallet is still there, locked', await until(async () => (await screen(p)) === 'unlock', 45000), await screen(p));
    await unlock(p);
    check('and the password opens it', await until(async () => (await screen(p)) === 'home', 45000), await screen(p));
    check('pictures of the wallet are refused', /\bSECURE\b/.test(sh(`dumpsys window windows | grep -A12 '${PKG}/' | grep -E 'fl=|flags' || true`)));
    crash('release');
  },
  // the file that wallet.oys.bio offers now, as somebody gets it: the hash that the page names, a first install, a first start
  async published() {
    const site = 'https://wallet.oys.bio', html = await (await fetch(site)).text(), at = html.match(/href="(\/downloads\/OysBio-Wallet-[\d.]+\.apk)"/)?.[1];
    const r = await fetch(site + at), file = Buffer.from(await r.arrayBuffer()), hash = crypto.createHash('sha256').update(file).digest('hex');
    check('the page offers the file with the hash it names', r.ok && html.includes(`>${hash}<`), `${at} ${r.status} ${r.headers.get('content-type')} ${file.length} ${hash}`);
    const apk = path.join(SHOTS, '..', 'published.apk'); fs.writeFileSync(apk, file);
    adb('uninstall', PKG); adb('logcat', '-b', 'all', '-c'); adb('install', apk); open();
    const p = await main(); check('it installs and shows the wallet', await until(async () => (await screen(p)) === 'welcome', 60000), await screen(p)); crash('published');
  },
  async old() {
    fresh(APP); await sleep(6000);
    const t = [...dump().matchAll(/text="([^"]+)"/g)].map((m) => m[1]).join(' ');
    check('an old WebView gives a message, not an empty screen', /WebView/.test(t), t.slice(0, 300)); shot('01-old'); crash('old');
  },
};
fs.mkdirSync(SHOTS, { recursive: true });
for (const n of wanted) {
  say(`== ${n}`);
  const t0 = Date.now(), from = notes.length;
  try { await parts[n](); } catch (e) { check(n, false, e.message.slice(0, 500)); try { shot(`fail-${n}`); crash(n); } catch { /* the device is gone */ } }
  say(`${n}: ${Math.round((Date.now() - t0) / 1000)} s`);
  if (CI) console.log(`::${notes.slice(from).some((t) => t.startsWith('FAIL')) ? 'error' : 'notice'} title=${level}::${notes.slice(from - 1).join('\n').slice(0, 3900).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A')}`); // the run's page shows it
  try { adb('get-state'); } catch { check('the device is still there', false); break; }
}
const bad = results.filter((r) => !r).length;
say(`${results.length - bad} of ${results.length} passed`);
process.exit(bad ? 1 : 0);
