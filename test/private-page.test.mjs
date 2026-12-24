// The private page of the wallet (src/private/, 0.9.0): the same files as the app, the circuit programs that were published, what the build
// puts out, and what the background has signed for it. With the real Testnet and real proofs: private-page-live.mjs.
//   node --test test/private-page.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { differing, lockDiffering, haveSource, FILES } from '../sync-private.mjs';
import { buildPrivate } from '../build-private.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WALLET = path.join(HERE, '..'), PAGE = path.join(WALLET, 'src', 'private');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

test('the page is the one pinned by private-app.sha256 (runs in every checkout, also without the app)', () => assert.deepEqual(lockDiffering(), []));
test('the page is the one of the app, byte for byte', { skip: haveSource() ? false : 'the app is not in this copy' }, () => assert.deepEqual(differing(), []));

test('the circuit programs are the published ones, and the proving keys are named by their SHA-256', () => {
  const { circuits } = JSON.parse(read(PAGE, 'circuits.json'));
  assert.deepEqual(Object.keys(circuits).sort(), ['L', 'S']);
  for (const c of Object.values(circuits)) {
    const bytes = fs.readFileSync(path.join(PAGE, 'circuits', c.wasm.file)), sha = crypto.createHash('sha256').update(bytes).digest('hex');
    assert.equal(sha, c.wasm.sha256); assert.equal(bytes.length, c.wasm.bytes);
    for (const f of [c.wasm, c.zkey]) assert.ok(f.file.includes(`.${f.sha256.slice(0, 16)}.`), f.file);
  }
  const published = path.join(WALLET, '..', 'explorer', 'web', 'public', 'shielded', 'circuits.json');
  if (fs.existsSync(published)) assert.deepEqual(JSON.parse(read(published)).circuits, circuits);
});

test('the page speaks to OysBio only', () => {
  const urls = ['net.js', 'page.js', 'store.js', 'wallet.js', 'prover.js', 'parts.js', 'Page.vue'].flatMap((f) => code(read(PAGE, f)).match(/https?:\/\/[^\s'"`)$]+/g) || []);
  assert.ok(urls.length >= 2, 'the two explorers');
  for (const u of urls) assert.match(new URL(u).hostname, /(^|\.)oys\.bio$/, u);
  const m = JSON.parse(read(WALLET, 'src', 'manifest.json')), csp = m.content_security_policy.extension_pages;
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval';/); // WebAssembly, no eval and no other origin
  assert.doesNotMatch(csp, /'unsafe-eval'|'unsafe-inline'|script-src[^;]*https?:/);
  assert.deepEqual(m.permissions, ['storage', 'alarms', 'sidePanel']); assert.equal(m.web_accessible_resources, undefined); assert.equal(m.externally_connectable, undefined);
});

test('the build: no code from elsewhere, nothing that a strict page would refuse', async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'oys-private-'));
  try {
    await buildPrivate(out, { bundle: true, minify: true, target: 'chrome111', legalComments: 'none', define: {} });
    for (const f of ['private.html', 'private.js', 'private.css', 'private-worker.js']) assert.ok(fs.statSync(path.join(out, f)).size > 200, f);
    const page = read(out, 'private.html');
    // the policy names the two explorers and the two RPC nodes it may read (OYS-825; the nodes for the anchor check, 0.10.16); nothing else
    // in the page names another site
    assert.match(page, /<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src 'self' https:\/\/explorer\.oys\.bio https:\/\/explorer-testnet\.oys\.bio https:\/\/rpc\.oys\.bio https:\/\/testnet-rpc\.oys\.bio">/);
    const html = page.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
    assert.doesNotMatch(html, /https?:\/\/|\son[a-z]+=|<script(?![^>]*src=)/i);
    for (const u of read(out, 'private.css').matchAll(/url\(([^)]*)\)/g)) assert.doesNotMatch(u[1], /^["']?(https?:)?\/\//, u[1].slice(0, 60));
  } finally { fs.rmSync(out, { recursive: true, force: true }); }
});

test('a long list is not cut off by the lock of the wallet: work on the page and every proof count as use', () => {
  const prover = code(read(PAGE, 'prover.js')), w = code(read(PAGE, 'wallet.js')), bg = code(read(WALLET, 'src', 'background.js'));
  assert.match(prover, /open = setInterval\(stay, 21_000\), limit = setTimeout\(.*PROVE_LIMIT\);\s+stay\(\);/); assert.match(prover, /finally\(\(\) => \{ clearInterval\(open\); clearTimeout\(limit\); \}\)/);
  assert.match(prover, /PROVE_LIMIT = \d+ \* 60_000/); // WC5: a stalled key download ends, so it cannot keep the wallet unlocked
  assert.match(read(PAGE, 'Page.vue'), /\['pointerdown', 'keydown'\]\) addEventListener\(e, \(\) => \{ stay\(\); remember\(\); \}/);
  assert.match(w, /if \(!wallet\.unlocked \|\| Date\.now\(\) - asked < 20_000\) return;/); // nothing is asked of a locked wallet
  assert.match(bg, /lockIfIdle\(\)\s+\.then\(\(\) => \(PASSIVE\.has\(msg\.action\) \? null : touch\(\)\)\)/); // and a wallet whose time is over locks before it counts the use
  assert.ok(!/PASSIVE = new Set\(\[[^\]]*pvState/.test(bg)); // the page's own keep-alive (stay) is use; its timer of what was read is not
});

test('the page keeps no key and asks the background by name only; the background signs four things for it', () => {
  // Page.vue keeps one thing in the browser's memory (0.10.0): which screen and network the wallet's window showed, so that it opens there again
  const allowed = (f, s) => (f === 'Page.vue' ? s.replace("chrome.storage.session.set({ [MARK]: { view: VIEW, net: NET.key, at: Date.now() } })", '').replace("chrome.storage.session.remove(MARK)", '') : s);
  for (const f of ['page.js', 'Page.vue', 'net.js', 'store.js', 'parts.js', 'wallet.js', 'prover.js', 'api.js']) assert.doesNotMatch(allowed(f, code(read(PAGE, f))), /localStorage|sessionStorage|indexedDB|chrome\.storage\.(local|session|sync|managed)|innerHTML|v-html|eval\(|new Function/, f);
  const bg = code(read(WALLET, 'src', 'background.js'));
  for (const a of ['pvText', 'pvOrder', 'pvAddQuote', 'pvAdd']) assert.match(bg, new RegExp(`async ${a}\\([^)]*\\) \\{\\s+const \\{[^}]*\\} = await pvAccount\\(`), `${a} checks network and account first`);
  // and the chat (0.10.0): its key text and two calls of the chat contract, likewise after network and account
  for (const a of ['ctText', 'ctQuote', 'ctSend']) assert.match(bg, new RegExp(`async ${a}\\([^)]*\\) \\{\\s+const \\{[^}]*\\} = await ctAccount\\(`), `${a} checks network and account first`);
  const reads = /const PV_READ = new Set\(\[([^\]]*)\]\)/.exec(bg)[1];
  assert.deepEqual(reads.match(/eth_\w+/g).sort(), ['eth_blockNumber', 'eth_call', 'eth_getBalance', 'eth_getCode', 'eth_getTransactionReceipt']); // reads, nothing that sends
  assert.equal(FILES.length, new Set(FILES).size);
});

test('WP1: the side-panel button asks before it closes the window while a list is being paid', () => {
  const v = read(PAGE, 'Page.vue');
  assert.match(v, /function toSide\(\) \{\s*if \(!mayLeave\(\)\) return;/);
});

// OYS-932 (0.10.11): the prover worker checks every circuit file against SHA-256 values fixed in its own build (shielded-pins.js),
// and those values are the wallet's own circuits.json, so a changed file is refused even when a list beside it was changed too.
test('the worker pins the circuit files, and the pins are the ones of circuits.json', async () => {
  assert.ok(FILES.includes('lib/shielded-pins.js'));
  const { SHIELDED_PINS, PINNED_SHA256 } = await import(new URL('../src/private/app/lib/shielded-pins.js', import.meta.url));
  assert.deepEqual(JSON.parse(JSON.stringify(SHIELDED_PINS)), JSON.parse(read(PAGE, 'circuits.json')).circuits);
  for (const c of Object.values(SHIELDED_PINS)) for (const f of [c.wasm, c.zkey]) assert.ok(PINNED_SHA256.has(f.sha256), f.file);
  const worker = code(read(PAGE, 'app', 'lib', 'shielded-worker.js'));
  assert.match(worker, /import \{ PINNED_SHA256 \} from '\.\/shielded-pins\.js'/);
  assert.match(worker, /digest !== f\.sha256 \|\| !PINNED_SHA256\.has\(digest\)/);
});
