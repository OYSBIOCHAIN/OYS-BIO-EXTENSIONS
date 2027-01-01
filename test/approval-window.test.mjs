// A request that arrives in the moment in which the approval window closes itself must still get a window.
//   node --test test/approval-window.test.mjs
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { load, ui, page, L, S, ev, RPC, server, sleep } from './fake-chrome.mjs';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
await load('background.js', 'approval-window-bg.mjs');
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
const address = (await ui('state')).accounts[0].address;

// windows as Chrome has them: one that closes itself is still there for a moment
const open = new Set(); let next = 100, made = 0;
chrome.windows.create = async () => { await sleep(1); open.add(++next); made++; return { id: next }; };
chrome.windows.update = async (id) => { await null; if (!open.has(id)) throw new Error('No window with id'); return {}; };
const gone = async (id) => { open.delete(id); for (const f of ev.winRemoved) await f(id); };
// what popup.js does when nothing waits: it asks, and closes unless it must stay
const windowCloses = async (id) => { const r = await ui('closing', { windowId: id }); if (r.stay) return false; await sleep(3); await gone(id); return true; };

const connected = async (n) => {
  await page(`c${n}`, 'wallet_requestPermissions', [{ eth_accounts: {} }]);
  const { windowId, pending } = await S.get(['windowId', 'pending']);
  await ui('resolve', { id: Object.keys(pending)[0], approve: true, from: address });
  return windowId;
};
const answered = async (n) => {
  const now = await S.get(['windowId', 'pending']);
  assert.equal(Object.keys(now.pending).length, 1, `${n}: the request is still there`);
  assert.ok(now.windowId != null && open.has(now.windowId), `${n}: the request waits without a window`);
  await ui('resolve', { id: Object.keys(now.pending)[0], approve: false }); await windowCloses(now.windowId);
};

test('a signature asked for after the connect window closed opens a new one', async () => {
  await windowCloses(await connected('a')); const before = made; await page('sa', 'personal_sign', ['0x6869', address]); assert.equal(made, before + 1); await answered('after');
});
test('a signature asked for in the moment in which the connect window closes itself is not left without a window', async () => {
  const windowId = await connected('b'), set = S.set; let closes = null;
  // the window asks whether it may close just before the new request is written down
  S.set = async (o) => { if (!closes && o.pending && Object.values(o.pending).some((x) => x.kind === 'sign')) { closes = windowCloses(windowId); for (let i = 0; i < 6; i++) await null; } return set.call(S, o); };
  await page('sb', 'personal_sign', ['0x6869', address]); S.set = set; assert.ok(closes); await closes; await sleep(20); await answered('meanwhile');
});
