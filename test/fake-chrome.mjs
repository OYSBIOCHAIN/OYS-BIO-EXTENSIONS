// A made-up Chrome and a made-up chain around the real src/background.js and src/popup.js, for the unit tests: no browser.
import http from 'node:http';
import fs from 'node:fs';
import { build } from 'esbuild';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
export const changed = [];
function area(name) {
  let d = {};
  return {
    raw: () => d,
    async get(k) { await null; if (k == null) return clone(d); const o = {}; if (typeof k === 'string') k = [k]; if (Array.isArray(k)) { for (const x of k) if (x in d) o[x] = clone(d[x]); return o; } for (const x of Object.keys(k)) o[x] = x in d ? clone(d[x]) : k[x]; return o; },
    async set(o) { await null; const c = {}; for (const [k, v] of Object.entries(o)) { c[k] = { oldValue: d[k], newValue: clone(v) }; d[k] = clone(v); } for (const f of changed) f(c, name); },
    async remove(k) { await null; for (const x of [].concat(k)) delete d[x]; },
    async clear() { await null; d = {}; },
  };
}
export const L = area('local'), S = area('session');
export const ev = { message: [], winRemoved: [], tabRemoved: [], alarm: [] };
export const toTabs = [];
let win = 0;
const lst = (a) => ({ addListener: (f) => a.push(f), removeListener() {} });
globalThis.chrome = {
  storage: { local: Object.assign(L, { setAccessLevel: async (x) => { L.level = x.accessLevel; } }), session: S, onChanged: lst(changed) },
  runtime: { id: 'ext', getURL: (p) => 'chrome-extension://ext/' + p, getManifest: () => ({ version: '0.9.2', name: 'OysBio Wallet' }), onMessage: lst(ev.message), onInstalled: lst([]), onStartup: lst([]), sendMessage: async () => {} },
  windows: { create: async () => ({ id: ++win }), update: async (id) => { if (id !== win) throw new Error('gone'); }, onRemoved: lst(ev.winRemoved) },
  tabs: { sendMessage: async (id, m, o) => { toTabs.push({ id, m: clone(m), o, at: Date.now() }); }, query: async () => [], onRemoved: lst(ev.tabRemoved), create: async () => ({}) },
  alarms: { get: async () => ({}), create() {}, onAlarm: lst(ev.alarm) },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
};
export const chain = { delay: 0, sent: [], methods: [], gasPrice: 1000000000n, code: '0x', call: () => '0x', onMethod: null };
export const server = http.createServer((q, r) => {
  let b = ''; q.on('data', (c) => (b += c)); q.on('end', async () => {
    const one = async (m) => {
      chain.methods.push(m.method);
      if (chain.onMethod) await chain.onMethod(m);
      const gp = typeof chain.gasPrice === 'function' ? chain.gasPrice() : chain.gasPrice;
      const A = { eth_chainId: '0x110a5', eth_blockNumber: '0x10', eth_getTransactionCount: '0x' + (chain.nonce ? chain.nonce() : 1).toString(16), eth_estimateGas: '0x5208', eth_gasPrice: '0x' + gp.toString(16), eth_maxPriorityFeePerGas: '0x1', eth_getBalance: '0x' + (10n ** 24n).toString(16), eth_getCode: chain.code };
      let result = A[m.method];
      if (chain.answer) { const a = await chain.answer(m); if (a && a.drop) return a; if (a !== undefined) return a && a.error ? { jsonrpc: '2.0', id: m.id, error: a.error } : { jsonrpc: '2.0', id: m.id, result: a }; }
      if (m.method === 'eth_getBlockByNumber') result = { number: '0x10', hash: '0x' + '1'.repeat(64), parentHash: '0x' + '0'.repeat(64), baseFeePerGas: '0x' + gp.toString(16), gasLimit: '0x1c9c380', gasUsed: '0x0', timestamp: '0x1', transactions: [], difficulty: '0x1', extraData: '0x', logsBloom: '0x', miner: '0x' + '0'.repeat(40), mixHash: '0x' + '0'.repeat(64), nonce: '0x0', receiptsRoot: '0x' + '0'.repeat(64), sha3Uncles: '0x' + '0'.repeat(64), size: '0x1', stateRoot: '0x' + '0'.repeat(64), transactionsRoot: '0x' + '0'.repeat(64), uncles: [] };
      if (m.method === 'eth_call') { result = chain.call(m.params[0]); if (result && result.error) return { jsonrpc: '2.0', id: m.id, error: result.error }; }
      if (chain.answer) { const x = await chain.answer(m); if (x !== undefined) return { jsonrpc: '2.0', id: m.id, result: x }; }
      if (m.method === 'eth_feeHistory') return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } };
      if (m.method === 'eth_sendRawTransaction') { if (chain.delay) await sleep(chain.delay); chain.sent.push(m.params[0]); if (chain.onMethod) await sleep(60); result = '0x' + String(chain.sent.length).padStart(64, 'a'); }
      return { jsonrpc: '2.0', id: m.id, result: result === undefined ? null : result };
    };
    const j = JSON.parse(b); const out = Array.isArray(j) ? await Promise.all(j.map(one)) : await one(j);
    if ([].concat(out).some((x) => x.drop)) return r.destroy(); // { drop: true }: the connection ends without an answer
    r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(out));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
export const RPC = `http://127.0.0.1:${server.address().port}`;
const W = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'); const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'oys-wallet-unit-'));
const common = { bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error', define: { __OYS_SOON__: 'false' }, banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" } };
export async function load(entry, out, plugins = [], define = {}) { await build({ ...common, define: { ...common.define, ...define }, entryPoints: [path.join(W, 'src', entry)], outfile: path.join(TMP, out), plugins }); return import(pathToFileURL(path.join(TMP, out))); }
export const ui = (action, args = {}) => new Promise((res) => ev.message[0]({ type: 'oys-ui', action, args }, { id: 'ext', url: 'chrome-extension://ext/popup.html' }, res));
export const page = (id, method, params, o = {}) => new Promise((res) => ev.message[0]({ type: 'oys-rpc', id, method, params }, { id: 'ext', url: (o.origin || 'https://shop.example') + '/', origin: o.origin || 'https://shop.example', tab: { id: o.tab || 7 }, documentId: o.doc || 'doc1' }, res));
