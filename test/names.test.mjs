// OysBio Names in the wallet (0.10.12): an optional, free name for an account. Mainnet shows nothing of it while its
// registry address is empty; a wallet without a name works as before; a name on Send always resolves on the chain.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeFunctionData, encodeFunctionResult, recoverTypedDataAddress, getAddress } from 'viem';
import { load, ui, L, chain, RPC, server } from './fake-chrome.mjs';
import { NAMES, namesOf, NAMES_READ_ABI, recipientKind, statusWords, expiryWords } from '../src/core/names-net.js';
import { namesTypedData } from '../src/core/names.js';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => fs.readFileSync(path.join(HERE, '..', 'src', ...p), 'utf8');

const TESTNET = { key: 'testnet', oysbio: true, id: 69798 }, MAINNET = { key: 'mainnet', oysbio: true, id: 69797 };

// ---- the background, against the fake chain ----
const CONTRACT = NAMES.testnet.contract.toLowerCase();
const held = new Map(); // address(lower) -> [name, expiry]
let lastRelay = null;
chain.call = (c) => {
  if (String(c.to).toLowerCase() !== CONTRACT) return '0x';
  const { functionName, args } = decodeFunctionData({ abi: NAMES_READ_ABI, data: c.data });
  const out = (r) => encodeFunctionResult({ abi: NAMES_READ_ABI, functionName, result: r });
  if (functionName === 'difficulty') return out(18);
  if (functionName === 'nonces') return out(0n);
  if (functionName === 'heldBy') return out(held.get(args[0].toLowerCase()) || ['', 0n]);
  if (functionName === 'addressOf') { const e = [...held.entries()].find(([, v]) => v[0] === args[0]); return out(e ? getAddress(e[0]) : '0x0000000000000000000000000000000000000000'); }
  if (functionName === 'statusOf') { const taken = [...held.values()].some((v) => v[0] === args[0]); return out([taken ? 3 : 2, '0x0000000000000000000000000000000000000000', 0n, '']); }
  return '0x';
};
const TX = '0x' + 'cd'.repeat(32);
chain.answer = (m) => (m.method === 'eth_getTransactionReceipt' && m.params[0] === TX
  ? { transactionHash: TX, transactionIndex: '0x0', blockHash: '0x' + '1'.repeat(64), blockNumber: '0x10', from: '0x' + '0'.repeat(40), to: CONTRACT, cumulativeGasUsed: '0x1', gasUsed: '0x1', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: '0x' + '0'.repeat(512), status: '0x1', type: '0x2' }
  : undefined);
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  if (String(url) !== NAMES.testnet.relay) return realFetch(url, o);
  lastRelay = JSON.parse(o.body);
  if (lastRelay.action === 'register') held.set(lastRelay.owner.toLowerCase(), [lastRelay.name, 1830000000n]);
  return new Response(JSON.stringify({ ok: true, action: lastRelay.action, name: lastRelay.name, owner: lastRelay.owner, txHash: TX }), { status: 200, headers: { 'content-type': 'application/json' } });
};

await load('background.js', 'bg-names.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
const me = (await ui('state')).accounts[0].address;

test('names: optional per network: Mainnet hidden while its address is empty, Testnet on, custom networks never', () => {
  assert.equal(namesOf(MAINNET), NAMES.mainnet.contract ? NAMES.mainnet : null);
  if (!NAMES.mainnet.contract) assert.equal(namesOf(MAINNET), null);
  assert.equal(namesOf(TESTNET).contract, '0x28e0d9d44809b847f589f3d75148a9a55db8c1a4');
  assert.equal(NAMES.testnet.difficulty, 18);
  assert.equal(namesOf({ key: 'testnet', oysbio: false, id: 69798 }), null, 'a custom network named testnet gets no registry');
  assert.equal(namesOf({ key: 'mine', oysbio: true }), null);
});

test('names: what was typed in To: an address stays an address, a name is a name, the rest is neither', () => {
  assert.deepEqual(recipientKind('0x' + 'ab'.repeat(20)), { kind: 'address', address: '0x' + 'ab'.repeat(20) });
  assert.deepEqual(recipientKind(' Arnod07 '), { kind: 'name', name: 'arnod07' });
  assert.equal(recipientKind('abc').kind, 'none', 'too short');
  assert.equal(recipientKind('abcdefghijk').kind, 'none', 'too long');
  assert.equal(recipientKind('-arnod').kind, 'none');
  assert.equal(statusWords({ status: 'available' }, 'arnod07').tone, 'good');
  assert.match(statusWords({ status: 'lookalike', conflict: 'arnod07' }, 'arn0d07').text, /Too close to arnod07/);
  assert.equal(statusWords({ status: 'active' }, 'arnod07').tone, 'bad');
  const now = Date.parse('2026-12-23T00:00:00Z');
  assert.match(expiryWords(now / 1000 + 10 * 86400, now), /Free until 2027-01-02 \(10 days\)/);
  assert.match(expiryWords(now / 1000 - 5 * 86400, now), /renew within 25 days/);
  assert.equal(expiryWords(0), '');
});

test('names: the wallet copy of names.js is the canonical one (contracts/lib/names.mjs), when both are here', (t) => {
  const canon = path.join(HERE, '..', '..', 'contracts', 'lib', 'names.mjs');
  if (!fs.existsSync(canon)) return t.skip('contracts/ is not next to the wallet here');
  assert.equal(src('core', 'names.js').replace(/\r/g, ''), fs.readFileSync(canon, 'utf8').replace(/\r/g, ''));
});

test('names: optional in the popup: Skip on the name step, no name step where there is no registry, no name needed to send', () => {
  const p = src('popup.js');
  assert.match(p, /data-act="name-skip"/);
  assert.match(p, /\? 'Skip' : 'Cancel'/);
  assert.match(p, /r && r\.on \? go\('pickName', \{ first: true, pick: \{ q: '' \} \}\) : go\('home'\)/, 'backup-done goes home where names are off');
  assert.match(p, /if \(act === 'name-skip'\) return go\(view\.first \? 'home' : 'accounts'\)/);
  assert.match(p, /const nmOn = \(\) => !!\(nmState && nmState\.on/, 'nothing of names shows unless the registry answered on');
  assert.match(p, /!\/\^0x\/i\.test\(v\.to\.trim\(\)\)/, 'input starting with 0x is always an address, never a name');
  assert.match(p, /name verified on chain/);
  assert.match(p, /First time sending to/);
});


test('names (background): Mainnet answers off; Testnet answers on with no name for a new wallet', async () => {
  await ui('setNetwork', { key: 'mainnet' });
  if (!NAMES.mainnet.contract) assert.deepEqual(await ui('namesState', { fresh: true }), { ok: true, on: false });
  await ui('setNetwork', { key: 'testnet' });
  const s = await ui('namesState', { fresh: true });
  assert.equal(s.ok, true);
  assert.equal(s.on, true);
  assert.equal(s.chainId, 69798);
  assert.equal(s.difficulty, 18);
  assert.deepEqual(s.names, {}, 'a wallet without a name: nothing to show, nothing needed');
});

test('names (background): a name nobody holds is a plain error, never a guess', async () => {
  const r = await ui('nameResolve', { name: 'nobody77' });
  assert.equal(r.ok, undefined);
  assert.match(r.error, /No wallet holds the name nobody77/);
  const bad = await ui('nameResolve', { name: '0x12' });
  assert.ok(bad.error);
  const st = await ui('nameStatus', { names: ['arnod07', 'ab'] });
  assert.deepEqual(st.list.map((x) => x.status), ['available', 'invalid']);
});

test('names (background): register signs EIP-712 with the account, the relay sends it, the name then resolves', async () => {
  const r = await ui('nameAct', { action: 'register', name: 'Arnod07', powNonce: '12345', from: me, network: 'testnet' });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.name, 'arnod07');
  assert.equal(r.hash, TX);
  assert.equal(lastRelay.owner, me);
  assert.equal(lastRelay.powNonce, '12345');
  const typed = namesTypedData('register', { chainId: 69798, contract: NAMES.testnet.contract, name: 'arnod07', owner: me, powNonce: 12345n, nonce: 0n, deadline: lastRelay.deadline });
  assert.equal(await recoverTypedDataAddress({ ...typed, signature: lastRelay.sig }), me, 'the signature is the account\'s own');
  const res = await ui('nameResolve', { name: 'arnod07' });
  assert.equal(res.address, me);
  const s = await ui('namesState', {});
  assert.equal(s.names[me.toLowerCase()].name, 'arnod07', 'the cache is cleared after a change');
  // a window that showed another account, or another network, signs nothing
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnod07', from: '0x' + '11'.repeat(20), network: 'testnet' })).error);
  assert.ok((await ui('nameAct', { action: 'renew', name: 'arnod07', from: me, network: 'mainnet' })).error);
  assert.ok((await ui('nameAct', { action: 'register', name: 'other77', from: me, network: 'testnet' })).error, 'no proof of work, nothing sent');
});
