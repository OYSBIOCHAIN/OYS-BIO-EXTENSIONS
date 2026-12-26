// OysBio Mail state in the wallet (0.10.22): the Email tab follows email.oys.bio (read, starred, in Trash, deleted), and what the user
// changes in the wallet goes back. Against a stand-in of the frozen server contract (POST /api/wallet-state/query and /update): the
// signed text is rebuilt here on its own and the signature recovered, the nonce used once, the time checked. No network.
// Made-up people only (arnold07): the key comes from fixed test words.
//   node --test test/mail-sync.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { keccak256, stringToHex, recoverMessageAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import * as ms from '../src/core/mail-sync.js';
import { makeMailSync, MAIL_SYNC_LIMITS } from '../src/mail-sync.js';
import { MAIL_CHAT, MAIL_NET, SEALED_TOPIC, decodeSealed } from '../src/core/mail-inbox.js';
import { markOf, idOf } from '../src/core/inbox.js';
import { html, text, isSafeHTML } from '../src/core/safe-html.js';

const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.join(HERE, '..'), SRC = path.join(ROOT, 'src');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8').replace(/\r/g, '');
const person = (label) => { const account = privateKeyToAccount(keccak256(stringToHex(`oysbio wallet mail test: ${label}`))); return { label, account, low: account.address.toLowerCase() }; };
const idN = (n, li = 0) => `0x${n.toString(16).padStart(64, '0')}:${li}`;
const T0 = Date.parse('2026-12-25T12:00:00Z');
const QUERY = 'https://email.oys.bio/api/wallet-state/query', UPDATE = 'https://email.oys.bio/api/wallet-state/update';
const rowOf = (k, extra = {}) => ({ k, d: Math.floor(T0 / 1000) - 60, out: false, fa: '0x' + '1'.repeat(40), fm: null, fn: 'kirana21', s: 'Hello', sig: 'wallet', nm: true, auth: null, read: false, att: 0, ...extra });
const keys = (list) => list.map((x) => x.k);
const SALT = '5a17'.repeat(16); // the notifications' salt (hex, as watch.js makes it)
const A = idN(1), B = idN(2), C = idN(3), D = idN(4), E = idN(5), F = idN(6, 17);

// ---- the stand-in of email.oys.bio: the frozen contract, word for word ----
function makeServer({ me, clock }) {
  const mail = new Map(), dead = new Set(), used = new Set(), calls = [];
  const srv = { mail, dead, calls, statuses: [], mode: null, skew: 0, gate: null };
  // the signed text, built here on its own (not with the wallet's stateText)
  const textOf = (b, kind) => {
    const head = `OysBio Mail state\nemail.oys.bio\n${b.address}\n${b.ts}\n${b.nonce}\n${kind}`;
    return kind === 'query' ? head : `${head}\n${b.action}\n${b.ids.join(',')}`;
  };
  srv.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url, init, body });
    const res = await handle(url, init, body);
    srv.statuses.push(res.status);
    return res;
  };
  const handle = async (url, init, body) => {
    if (srv.gate) await srv.gate;
    if (srv.mode === 'offline') throw new TypeError('Failed to fetch');
    const answer = (status, json) => ({ status, headers: { get: (h) => (String(h).toLowerCase() === 'date' ? new Date(clock.t + srv.skew * 1000).toUTCString() : null) }, json: async () => json });
    if (srv.mode === 'html') return { status: 502, headers: { get: () => null }, json: async () => { throw new SyntaxError('Unexpected token <'); } };
    if (srv.mode === 'busy') return answer(429, { error: 'Too many requests' });
    if (srv.mode === 'nobox') return answer(404, { error: 'No active mailbox' });
    if (srv.mode === 'suspended') return answer(403, { error: 'Mailbox suspended' });
    if (srv.mode === 'replay') return answer(409, { error: 'Request already used' });
    const kind = url === QUERY ? 'query' : url === UPDATE ? 'update' : null;
    if (!kind || init.method !== 'POST') return answer(404, { error: 'Not found' });
    if (!init.headers || init.headers['content-type'] !== 'application/json') return answer(415, { error: 'JSON only' });
    const want = kind === 'query' ? 'address,nonce,sig,ts' : 'action,address,ids,nonce,sig,ts';
    if (Object.keys(body).sort().join(',') !== want) return answer(400, { error: 'Bad request' });
    if (!/^0x[0-9a-f]{40}$/.test(body.address) || !/^[0-9a-f]{16,64}$/.test(body.nonce) || !Number.isSafeInteger(body.ts)) return answer(400, { error: 'Bad request' });
    if (Math.abs(body.ts - (Math.floor(clock.t / 1000) + srv.skew)) > 300) return answer(400, { error: 'Request time out of range' });
    if (kind === 'update' && (!ms.SYNC_ACTIONS.includes(body.action) || !Array.isArray(body.ids) || body.ids.length < 1 || body.ids.length > 500)) return answer(400, { error: 'Bad request' });
    let signer = null;
    try { signer = (await recoverMessageAddress({ message: textOf(body, kind), signature: body.sig })).toLowerCase(); } catch { signer = null; }
    if (signer !== body.address) return answer(401, { error: 'Bad signature' });
    if (used.has(body.nonce)) return answer(409, { error: 'Request already used' });
    used.add(body.nonce);
    if (body.address !== me) return answer(404, { error: 'No active mailbox' });
    if (kind === 'query') {
      const items = [...mail].map(([id, x]) => ({ id, folder: x.folder, read: x.read, starred: x.starred, deleted: false }));
      for (const id of dead) items.push({ id, folder: null, read: true, starred: false, deleted: true });
      return answer(200, { ok: true, items, more: false });
    }
    const missing = body.ids.filter((id) => !mail.has(id));
    if (missing.length) return answer(404, { error: 'Unknown email', missing });
    for (const id of body.ids) {
      const x = mail.get(id);
      if (body.action === 'read' || body.action === 'unread') x.read = body.action === 'read';
      if (body.action === 'star' || body.action === 'unstar') x.starred = body.action === 'star';
      if (body.action === 'trash' && x.folder !== 'trash') { x.was = x.folder; x.folder = 'trash'; }
      if (body.action === 'restore' && x.folder === 'trash') x.folder = x.was || 'inbox';
    }
    return answer(200, { ok: true, done: body.ids.length });
  };
  srv.put = (id, folder = 'inbox', read = false, starred = false) => mail.set(id, { folder, read, starred });
  srv.updates = () => calls.filter((c) => c.url === UPDATE);
  srv.queries = () => calls.filter((c) => c.url === QUERY);
  return srv;
}

// ---- the background around mail-sync.js: storage, the seal, the activity turn, the mail watch, the account ----
function rig({ rows = [], label = 'arnold07', watchOn = true, signWith = null } = {}) {
  const p = person(label), me = p.low, signer = signWith ? person(signWith).account : p.account;
  const local = new Map(), session = new Map([['keyRaw', 'session-key-1']]);
  const store = (m) => ({
    async get(k) { if (k === null) return Object.fromEntries([...m].map(([a, b]) => [a, structuredClone(b)])); return m.has(k) ? { [k]: structuredClone(m.get(k)) } : {}; },
    async set(o) { for (const [a, b] of Object.entries(o)) m.set(a, structuredClone(b)); },
  });
  const sealWithKey = async (key, obj) => ({ sealedFor: key, box: JSON.stringify(obj) });
  const openWithKey = async (key, v) => { if (!v || v.sealedFor !== key) throw new Error('another key'); return JSON.parse(v.box); };
  let turn = Promise.resolve();
  const activityTurn = (fn) => { const r = turn.then(fn); turn = r.catch(() => {}); return r; };
  const signed = [];
  const account = { address: p.account.address, signMessage: async ({ message }) => { signed.push(message); return signer.signMessage({ message }); } };
  const r = { me, local, session, signed, settled: [], cleared: [], unlocked: true, wset: { watch: watchOn, desktop: false, mail: true }, clock: { t: T0 } };
  r.box = { on: true, box: label, boxHeld: true, err: null, first: false, scanning: false, history: { done: true, pct: 100 }, unread: rows.filter((x) => !x.read).length, list: rows };
  const current = async () => (r.unlocked ? { s: { keyRaw: session.get('keyRaw') }, account, address: p.account.address } : { s: { keyRaw: null }, account: null, address: null });
  const watch = { settings: async () => ({ ...r.wset }), saltOf: async () => SALT, settle: async ({ drop, read: rd }) => { r.settled.push({ drop: [...drop], read: [...rd] }); return [...drop, ...rd]; } };
  r.server = makeServer({ me, clock: r.clock });
  r.sync = makeMailSync({ L: store(local), S: store(session), current, mailRows: async () => r.box, sealWithKey, openWithKey, activityTurn, watch, clearAlert: (id) => r.cleared.push(id), fetchFn: r.server.fetch, now: () => r.clock.t });
  r.stateKey = `mailsync:${markOf(MAIL_NET, me)}`;
  r.state = () => (local.has(r.stateKey) ? JSON.parse(local.get(r.stateKey).box) : null);
  r.run = async (opts) => { await r.sync.sync(opts); await r.sync.idle(); };
  r.wait = async (d) => { r.clock.t += d; };
  return r;
}
const nid = (id) => idOf(SALT, MAIL_NET, 'mail', id);

// ======================= the rules (core/mail-sync.js) =======================

test('the id: the key of the Sealed event of the letter, "<tx>:<logIndex>" in lower case, the logIndex in decimal', () => {
  const tx = '0x' + 'AB'.repeat(32);
  const data = '0x' + (64).toString(16).padStart(64, '0') + '0'.repeat(64) + (1).toString(16).padStart(64, '0') + 'a1'.padEnd(64, '0');
  const rec = decodeSealed({ address: MAIL_CHAT, topics: [SEALED_TOPIC, '0x' + '00'.repeat(32)], data, blockNumber: '0x10', logIndex: '0x1a', transactionHash: tx });
  assert.equal(rec.key, '0x' + 'ab'.repeat(32) + ':26');
  assert.equal(ms.syncIdOf({ k: rec.key }), rec.key);
  for (const k of ['0x' + 'AB'.repeat(32) + ':26', '0x' + 'ab'.repeat(32) + ':026', '0x' + 'ab'.repeat(32) + ':1234567', '0x' + 'ab'.repeat(31) + ':1', 'ab'.repeat(32) + ':1', '0x' + 'ab'.repeat(32), '']) assert.equal(ms.syncIdOf({ k }), null, k);
  assert.equal(ms.syncIdOf(null), null);
  assert.equal(ms.syncIdOf({}), null);
  for (const k of [idN(1, 0), idN(1, 999999)]) assert.ok(ms.ID_RE.test(k), k);
  assert.equal(ms.SYNC_QUERY, QUERY);
  assert.equal(ms.SYNC_UPDATE, UPDATE);
  assert.deepEqual(ms.SYNC_ACTIONS, ['read', 'unread', 'trash', 'restore', 'star', 'unstar']);
  assert.equal(ms.IDS_MAX, 500);
});

test('the signed text, word for word: six lines for a query, the action and the ids after them for an update; nothing else is signed', () => {
  const address = '0x' + 'AbCd'.repeat(10), low = '0x' + 'abcd'.repeat(10), nonce = '0123456789abcdef0123456789abcdef';
  const q = ms.stateText({ address, ts: 1766664000, nonce, kind: 'query' });
  assert.equal(q, `OysBio Mail state\nemail.oys.bio\n${low}\n1766664000\n${nonce}\nquery`);
  assert.ok(!q.endsWith('\n') && !q.includes('\r'));
  const u = ms.stateText({ address, ts: 1766664000, nonce, kind: 'update', action: 'trash', ids: [B, A] });
  assert.equal(u, `OysBio Mail state\nemail.oys.bio\n${low}\n1766664000\n${nonce}\nupdate\ntrash\n${B},${A}`);
  assert.equal(ms.stateText({ address: low, ts: 1, nonce: 'a'.repeat(16), kind: 'query' }).split('\n')[4], 'a'.repeat(16));
  assert.equal(ms.stateText({ address: low, ts: 1, nonce: 'a'.repeat(64), kind: 'query' }).split('\n')[4], 'a'.repeat(64));
  const bad = [
    { nonce: 'a'.repeat(15) }, { nonce: 'a'.repeat(65) }, { nonce: 'ABCDEF0123456789' }, { nonce: '' },
    { ts: 0 }, { ts: 1.5 }, { ts: '1766664000' }, { ts: -1 },
    { address: '0x1234' }, { address: 'arnold07@oys.bio' }, { kind: 'delete' }, { kind: 'Query' },
    { kind: 'update', action: 'delete', ids: [A] }, { kind: 'update', action: 'trash', ids: [] }, { kind: 'update', action: 'trash' },
    { kind: 'update', action: 'trash', ids: ['0x' + 'AB'.repeat(32) + ':1'] }, { kind: 'update', action: 'trash', ids: [A + '\nquery'] },
    { kind: 'update', action: 'trash', ids: Array.from({ length: 501 }, (_, i) => idN(i + 1)) },
  ];
  for (const b of bad) assert.throws(() => ms.stateText({ address, ts: 1766664000, nonce, kind: 'query', ...b }), /mail state/, JSON.stringify(b).slice(0, 80));
  assert.doesNotThrow(() => ms.stateText({ address, ts: 1, nonce, kind: 'update', action: 'star', ids: Array.from({ length: 500 }, (_, i) => idN(i + 1)) }));
  const n1 = ms.newNonce(), n2 = ms.newNonce();
  assert.match(n1, /^[0-9a-f]{32}$/);
  assert.notEqual(n1, n2);
});

test('the answer of a query: folders, read, starred; deleted letters as such; a letter sent to oneself counts from its Inbox side', () => {
  const json = { ok: true, more: false, items: [
    { id: A, folder: 'inbox', read: true, starred: true, deleted: false },
    { id: B, folder: 'trash', read: false, starred: false, deleted: false },
    { id: C, folder: null, read: true, starred: false, deleted: true },
    { id: D, folder: 'sent', read: true, starred: false, deleted: false },
    { id: D, folder: 'inbox', read: false, starred: true, deleted: false },
    { id: E, folder: 'bogus', read: true, starred: false, deleted: false },
    { id: 'nope', folder: 'inbox', read: true, starred: false, deleted: false },
    null, 7, { folder: 'inbox' },
  ] };
  const s = ms.parseState(json);
  assert.deepEqual(Object.keys(s).sort(), [A, B, C, D].sort());
  assert.deepEqual(s[A], { f: 'inbox', r: true, s: true, d: false });
  assert.deepEqual(s[B], { f: 'trash', r: false, s: false, d: false });
  assert.deepEqual(s[C], { f: null, r: true, s: false, d: true });
  assert.deepEqual(s[D], { f: 'inbox', r: false, s: true, d: false });
  // the order of the two copies does not matter; a deleted Inbox copy hides the letter even with its Sent copy alive
  const pair = (x, y) => ms.parseState({ ok: true, items: [x, y] })[A];
  const inbox = { id: A, folder: 'inbox', read: true, starred: false, deleted: false }, sent = { id: A, folder: 'sent', read: true, starred: false, deleted: false };
  const gone = { id: A, folder: null, read: true, starred: false, deleted: true };
  assert.equal(pair(sent, inbox).f, 'inbox'); assert.equal(pair(inbox, sent).f, 'inbox');
  assert.equal(pair(sent, gone).d, true); assert.equal(pair(gone, sent).d, true);
  assert.equal(pair(gone, inbox).f, 'inbox');
  // only the letters asked about; not an answer -> null
  assert.deepEqual(Object.keys(ms.parseState(json, new Set([A, 'x']))), [A]);
  for (const j of [null, 'x', {}, { ok: false, items: [] }, { ok: true }, { ok: true, items: {} }]) assert.equal(ms.parseState(j), null);
  const many = { ok: true, items: Array.from({ length: 2600 }, (_, i) => ({ id: idN(i + 1), folder: 'inbox', read: false, starred: false, deleted: false })) };
  assert.equal(Object.keys(ms.parseState(many)).length, ms.ITEMS_MOST);
});

test('what shows: Trash in its own box; archived, spam and deleted letters gone; read and starred as in OysBio Mail; the wallet\'s own changes first', () => {
  const H = idN(8), G = idN(9);
  const rows = [rowOf(A), rowOf(B), rowOf(C), rowOf(D), rowOf(E), rowOf(F), rowOf(H, { read: true }), rowOf(G, { read: true })];
  const srv = {
    [A]: { f: 'inbox', r: true, s: true, d: false }, [B]: { f: 'trash', r: false, s: false, d: false }, [C]: { f: null, r: true, s: false, d: true },
    [D]: { f: 'archive', r: true, s: false, d: false }, [E]: { f: 'spam', r: false, s: false, d: false }, [H]: { f: 'inbox', r: false, s: false, d: false },
  };
  const o = ms.overlay(rows, srv, {});
  assert.deepEqual(keys(o.list), [A, F, H, G]);
  assert.deepEqual(keys(o.trash), [B]);
  assert.equal(o.trash[0].bin, true);
  const by = Object.fromEntries(o.list.map((x) => [x.k, x]));
  assert.equal(by[A].read, true); assert.equal(by[A].star, true);
  assert.equal(by[F].read, false); assert.equal(by[F].star, false); // not listed by the server: the chain's own state
  assert.equal(by[H].read, false, 'marked unread on the web wins over opened in the wallet');
  assert.equal(by[G].read, true);
  assert.equal(o.unread, 2);
  assert.deepEqual(o.list.map((x) => x.i), [0, 5, 6, 7]);
  assert.equal(o.trash[0].i, 1);
  // the wallet's changes over the server's
  const l = ms.overlay(rows, srv, { [A]: { r: false, p: ['r'] }, [F]: { t: true, p: ['t'] }, [B]: { t: false, p: ['t'] }, [D]: { t: false, p: ['t'] } });
  assert.deepEqual(keys(l.list), [A, B, H, G]);
  assert.deepEqual(keys(l.trash), [F]);
  assert.equal(l.list[0].read, false);
  assert.ok(!keys(l.list).includes(D) && !keys(l.trash).includes(D), 'an archived letter stays out of the tab');
  assert.equal(ms.viewOf(rowOf(A), srv[C], { t: false }).hidden, true, 'a deleted letter never comes back');
  // nothing from the server: the chain's list as it is
  assert.deepEqual(keys(ms.overlay(rows).list), keys(rows));
  assert.deepEqual(ms.overlay(null), { list: [], trash: [], unread: 0 });
});

test('the wallet\'s changes: undone before sent leaves nothing; batches of 500 in a fixed order; sent, refused, settled, pruned', () => {
  const s0 = { f: 'inbox', r: false, s: false, d: false };
  let loc = ms.markLocal({}, A, 'trash', undefined, 1);
  assert.deepEqual(loc, { [A]: { at: 1, t: true, p: ['t'] } });
  assert.deepEqual(ms.markLocal(loc, A, 'restore', undefined, 2), {}, 'an Undo before it was sent: nothing to send');
  assert.deepEqual(ms.markLocal(ms.markLocal({}, A, 'star', s0, 1), A, 'unstar', s0, 2), {});
  assert.deepEqual(ms.markLocal(ms.markLocal({}, A, 'read', s0, 1), A, 'unread', s0, 2), {});
  // in Trash on the server: a restore goes, its undo cancels it
  const st = { f: 'trash', r: true, s: false, d: false };
  loc = ms.markLocal({}, A, 'restore', st, 3);
  assert.deepEqual(ms.outboxOf(loc), [{ action: 'restore', ids: [A] }]);
  assert.deepEqual(ms.markLocal(loc, A, 'trash', st, 4), {});
  assert.equal(ms.markLocal({}, 'nope', 'trash', null, 1)['nope'], undefined);
  assert.deepEqual(ms.markLocal({ x: 1 }, A, 'delete', null, 1), { x: 1 });
  // the order of SYNC_ACTIONS, 500 ids at most each
  loc = {};
  for (const id of [A, B]) { loc = ms.markLocal(loc, id, 'star', s0, 5); loc = ms.markLocal(loc, id, 'read', s0, 5); }
  loc = ms.markLocal(loc, C, 'trash', s0, 5);
  assert.deepEqual(ms.outboxOf(loc), [{ action: 'read', ids: [A, B] }, { action: 'trash', ids: [C] }, { action: 'star', ids: [A, B] }]);
  let big = {};
  for (let i = 1; i <= 1201; i++) big[idN(i)] = { at: 1, t: true, p: ['t'] };
  assert.deepEqual(ms.outboxOf(big).map((b) => [b.action, b.ids.length]), [['trash', 500], ['trash', 500], ['trash', 201]]);
  assert.equal(new Set(ms.outboxOf(big).flatMap((b) => b.ids)).size, 1201);
  // sent: that field is the server's now; changed again meanwhile: it still waits
  let sent = ms.sentLocal(loc, 'read', [A, B]);
  assert.deepEqual(sent[A].p, ['s']); assert.equal(sent[A].r, true);
  const again = ms.markLocal(loc, A, 'unread', s0, 6);
  assert.deepEqual(ms.sentLocal(again, 'read', [A])[A].p, (again[A].p));
  // refused for letters the server does not hold: kept here, never sent again
  const miss = ms.missingLocal(loc, [C]);
  assert.deepEqual(miss[C], { at: 5, t: true, p: [], x: true });
  assert.deepEqual(ms.outboxOf(miss).map((b) => b.action), ['read', 'star']);
  // a fresh answer: what was sent is the server's (a change on the web after it wins); what waits stays while it differs
  assert.deepEqual(ms.settle({ [A]: { at: 1, r: true, p: [] } }, { [A]: { f: 'inbox', r: false, s: false, d: false } }), {});
  assert.deepEqual(ms.settle({ [A]: { at: 1, r: true, p: ['r'] } }, { [A]: { f: 'inbox', r: false, s: false, d: false } }), { [A]: { at: 1, p: ['r'], r: true } });
  assert.deepEqual(ms.settle({ [A]: { at: 1, r: true, p: ['r'] } }, { [A]: { f: 'inbox', r: true, s: false, d: false } }), {});
  assert.deepEqual(ms.settle({ [A]: { at: 1, t: true, p: [], x: true } }, { [A]: { f: 'inbox', r: true, s: false, d: false } }), { [A]: { at: 1, p: ['t'], t: true } }, 'listed now: sent again');
  assert.deepEqual(ms.settle({ [A]: { at: 1, t: true, p: [], x: true } }, {}), { [A]: { at: 1, t: true, p: [], x: true } });
  // kept: the letters of the tab, others for two weeks, 500 at most (the newest)
  const now = T0, old = now - 15 * 86400_000;
  assert.deepEqual(Object.keys(ms.prune({ [A]: { at: old }, [B]: { at: old }, [C]: { at: now - 1000 }, nope: { at: now } }, new Set([A]), now)).sort(), [A, C].sort());
  big = {};
  for (let i = 1; i <= 600; i++) big[idN(i)] = { at: now - i };
  const kept = ms.prune(big, new Set(), now);
  assert.equal(Object.keys(kept).length, ms.LOC_MOST);
  assert.ok(kept[idN(1)] && !kept[idN(600)]);
});

test('what an answer means, how long to wait, the clock of the server', () => {
  const cases = [[200, { ok: true }, 'ok'], [200, null, 'fail'], [200, { ok: false }, 'fail'], [404, { error: 'Unknown email', missing: [A] }, 'missing'], [404, { error: 'No active mailbox' }, 'nobox'],
    [404, null, 'nobox'], [404, { missing: [] }, 'nobox'], [400, {}, 'clock'], [401, {}, 'refused'], [403, {}, 'suspended'], [409, {}, 'replay'], [429, {}, 'busy'], [500, {}, 'fail'], [502, null, 'fail'], [0, null, 'fail']];
  for (const [s, j, o] of cases) assert.equal(ms.outcomeOf(s, j), o, `${s} ${JSON.stringify(j)}`);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 10].map((n) => ms.waitOf(n)), [60e3, 120e3, 240e3, 480e3, 960e3, 1800e3, 1800e3]);
  assert.equal(ms.waitOf(1, 'busy'), 120e3);
  assert.equal(ms.waitOf(4, 'busy'), 480e3);
  assert.equal(ms.skewOf(new Date(T0 + 600e3).toUTCString(), T0), 600);
  assert.equal(ms.skewOf(new Date(T0 - 900e3).toUTCString(), T0), -900);
  assert.equal(ms.skewOf(new Date(T0 + 60e3).toUTCString(), T0), 0);
  assert.equal(ms.skewOf(new Date(T0 + 500 * 86400e3).toUTCString(), T0), 0);
  for (const h of [null, '', 'soon', undefined]) assert.equal(ms.skewOf(h, T0), 0);
});

// ======================= the background (mail-sync.js) against the stand-in =======================

const sixRows = () => [rowOf(A), rowOf(B), rowOf(C), rowOf(D), rowOf(E), rowOf(F)];
const sixOnServer = (r) => { r.server.put(A, 'inbox', true, true); r.server.put(B, 'trash'); r.server.dead.add(C); r.server.put(D, 'archive', true); r.server.put(E, 'spam'); r.server.put(F, 'inbox'); };

test('a query: one POST to email.oys.bio, no cookie, nothing cached, the lower-case address, a fresh nonce, the exact text signed', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, 1);
  const c = r.server.calls[0];
  assert.equal(c.url, QUERY);
  assert.equal(c.init.method, 'POST');
  assert.deepEqual(c.init.headers, { 'content-type': 'application/json' });
  assert.equal(c.init.credentials, 'omit');
  assert.equal(c.init.cache, 'no-store');
  assert.equal(c.init.redirect, 'error');
  assert.equal(c.init.referrerPolicy, 'no-referrer');
  assert.ok(c.init.signal, 'it gives up after a while');
  assert.deepEqual(Object.keys(c.body).sort(), ['address', 'nonce', 'sig', 'ts']);
  assert.equal(c.body.address, r.me);
  assert.match(c.body.nonce, /^[0-9a-f]{32}$/);
  assert.equal(c.body.ts, Math.floor(T0 / 1000));
  assert.deepEqual(r.signed, [`OysBio Mail state\nemail.oys.bio\n${r.me}\n${c.body.ts}\n${c.body.nonce}\nquery`]);
  // the tab now: Trash apart, archived / spam / deleted gone, read and starred as on the web
  const d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.list), [A, F]);
  assert.deepEqual(keys(d.trash), [B]);
  assert.equal(d.list[0].read, true); assert.equal(d.list[0].star, true);
  assert.equal(d.unread, 1);
  // the "New email" notifications: deleted ones leave, read ones are read, their alerts of the computer go
  const last = r.settled.at(-1);
  assert.deepEqual(last.drop.sort(), [B, C, D, E].map(nid).sort());
  assert.deepEqual(last.read, [nid(A)]);
  assert.deepEqual(r.cleared.sort(), [...last.drop, ...last.read].sort());
  // kept sealed under a name that is not the address; the letters of other accounts are not asked for
  assert.ok(r.local.has(r.stateKey) && /^mailsync:[0-9a-f]{24}$/.test(r.stateKey));
  for (const k of r.local.keys()) assert.ok(!k.toLowerCase().includes(r.me.slice(2)), k);
  assert.equal(r.local.get(r.stateKey).sealedFor, 'session-key-1');
  assert.equal(r.state().me, r.me);
});

test('at most about once a minute; a tab without letters asks nothing', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  await r.run({ manual: true });
  await r.wait(30e3); await r.run({ manual: true }); await r.run();
  assert.equal(r.server.calls.length, 1);
  await r.wait(MAIL_SYNC_LIMITS.QUERY_EVERY - 30e3);
  await r.run();
  assert.equal(r.server.calls.length, 2);
  assert.equal(MAIL_SYNC_LIMITS.QUERY_EVERY, 55_000);
  const empty = rig({ rows: [] });
  await empty.run({ manual: true });
  assert.equal(empty.server.calls.length, 0);
});

test('the alarm asks only while the mail watch runs; never while locked, never for an account whose Email tab was never opened', async () => {
  const r = rig({ rows: sixRows(), watchOn: false });
  sixOnServer(r);
  await r.run();
  assert.equal(r.server.calls.length, 0);
  r.wset.watch = true; r.wset.mail = false;
  await r.run();
  assert.equal(r.server.calls.length, 0);
  r.wset.mail = true;
  await r.run();
  assert.equal(r.server.calls.length, 1);
  await r.wait(120e3);
  r.box.on = false;
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, 1);
  r.box.on = true; r.unlocked = false;
  await r.run({ manual: true });
  assert.deepEqual(await r.sync.mark({ keys: [A], action: 'trash' }), { locked: true });
  assert.equal(r.server.calls.length, 1);
});

test('the switch: off sends nothing and shows the chain\'s list as it is; changes made meanwhile wait and go when it is on again', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  assert.equal(await r.sync.isOn(), true, 'on by default');
  await r.run({ manual: true });
  assert.deepEqual(await r.sync.setOn(false), { on: false });
  assert.deepEqual(r.local.get('mailSync'), { on: false });
  assert.equal(await r.sync.isOn(), false);
  const n = r.server.calls.length;
  await r.wait(120e3);
  await r.run({ manual: true }); await r.run();
  let d = await r.sync.dress(r.box, { refresh: true });
  await r.sync.idle();
  assert.equal(r.server.calls.length, n, 'no request while off');
  assert.deepEqual(keys(d.list), [A, B, C, D, E, F], 'what the server said is forgotten');
  d = (await r.sync.mark({ keys: [F], action: 'trash' }));
  assert.ok(!keys(d.list).includes(F)); assert.deepEqual(keys(d.trash), [F]);
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, n);
  assert.deepEqual(await r.sync.setOn(true), { on: true });
  await r.sync.idle();
  const [u] = r.server.updates();
  assert.ok(u, 'the change waited and went');
  assert.equal(u.body.action, 'trash'); assert.deepEqual(u.body.ids, [F]);
  assert.equal(r.server.mail.get(F).folder, 'trash');
  assert.equal(r.server.calls.at(-1).url, QUERY, 'then what the server holds');
  d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.list), [A]);
  assert.deepEqual(keys(d.trash).sort(), [B, F].sort());
  assert.deepEqual(r.state().loc, {}, 'nothing waits: the server holds it');
  r.sync.forget();
});

test('delete in the wallet: hidden at once (list, counts, notifications), sent once, signed with its action and ids', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  const out = await r.sync.mark({ keys: [A, F, A], action: 'trash' });
  assert.deepEqual(keys(out.list), []);
  assert.deepEqual(keys(out.trash).sort(), [A, B, F].sort());
  assert.equal(out.unread, 0);
  assert.ok(r.settled.at(-1).drop.includes(nid(A)) && r.settled.at(-1).drop.includes(nid(F)));
  await r.run({ manual: true });
  const ups = r.server.updates();
  assert.equal(ups.length, 1);
  const u = ups[0];
  assert.deepEqual(Object.keys(u.body).sort(), ['action', 'address', 'ids', 'nonce', 'sig', 'ts']);
  assert.equal(u.body.action, 'trash');
  assert.deepEqual(u.body.ids, [A, F]);
  assert.ok(r.signed.includes(`OysBio Mail state\nemail.oys.bio\n${r.me}\n${u.body.ts}\n${u.body.nonce}\nupdate\ntrash\n${A},${F}`));
  assert.equal(r.server.mail.get(A).folder, 'trash'); assert.equal(r.server.mail.get(F).folder, 'trash');
  // never twice; the next answer of the server keeps them in Trash
  await r.wait(60e3); await r.run({ manual: true }); await r.wait(60e3); await r.run();
  assert.equal(r.server.updates().length, 1);
  const d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.list), []); assert.deepEqual(keys(d.trash).sort(), [A, B, F].sort());
  // back from Trash, star, read and unread go the same way
  await r.sync.mark({ keys: [A], action: 'restore' });
  await r.sync.mark({ keys: [A], action: 'unstar' });
  await r.sync.mark({ keys: [F], action: 'read' });
  await r.run({ manual: true });
  assert.deepEqual(r.server.updates().slice(1).map((c) => [c.body.action, c.body.ids]), [['read', [F]], ['restore', [A]], ['unstar', [A]]]);
  assert.deepEqual(r.server.mail.get(A), { folder: 'inbox', read: true, starred: false, was: 'inbox' });
  r.sync.forget();
});

test('Undo before it was sent: nothing goes to the server', async () => {
  for (const asked of [false, true]) {
    const r = rig({ rows: sixRows() });
    sixOnServer(r);
    if (asked) await r.run({ manual: true });
    await r.sync.mark({ keys: [F], action: 'trash' });
    const d = await r.sync.mark({ keys: [F], action: 'restore' });
    assert.ok(keys(d.list).includes(F));
    assert.deepEqual(r.state().loc, {});
    await r.run({ manual: true });
    assert.equal(r.server.updates().length, 0, asked ? 'after a query' : 'before any query');
    r.sync.forget();
  }
});

test('offline: silent; the last state and the wallet\'s changes stay on view; tried again after a minute, then two, then sent', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  r.server.mode = 'offline';
  await r.sync.mark({ keys: [F], action: 'trash' });
  await assert.doesNotReject(r.run({ manual: true }));
  let d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.list), [A]); assert.deepEqual(keys(d.trash).sort(), [B, F].sort());
  assert.equal(r.state().fails, 1);
  const n = r.server.calls.length;
  await r.wait(30e3); await r.run({ manual: true }); await r.run();
  assert.equal(r.server.calls.length, n, 'waits a minute');
  await r.wait(31e3); await r.run();
  assert.equal(r.server.calls.length, n + 1);
  assert.equal(r.state().fails, 2);
  await r.wait(61e3); await r.run();
  assert.equal(r.server.calls.length, n + 1, 'then two');
  r.server.mode = null;
  await r.wait(60e3); await r.run();
  assert.equal(r.server.mail.get(F).folder, 'trash');
  assert.equal(r.state().fails, 0);
  d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.trash).sort(), [B, F].sort());
  // the nonces were never the same twice
  const nonces = r.server.calls.map((c) => c.body.nonce);
  assert.equal(new Set(nonces).size, nonces.length);
  r.sync.forget();
});

test('429, a broken answer, a refused signature: silent, the chain\'s list unchanged, a longer wait (429 at least two minutes)', async () => {
  for (const mode of ['busy', 'html']) {
    const r = rig({ rows: sixRows() });
    sixOnServer(r);
    r.server.mode = mode;
    const before = await r.sync.dress(r.box);
    await assert.doesNotReject(r.run({ manual: true }));
    assert.equal(r.server.calls.length, 1);
    assert.deepEqual(await r.sync.dress(r.box), before);
    await r.wait(61e3); await r.run();
    assert.equal(r.server.calls.length, mode === 'busy' ? 1 : 2, `${mode}: a minute, or two after a 429`);
    await r.wait(60e3); await r.run();
    assert.equal(r.server.calls.length, 2, mode);
  }
  // a signature the server does not take (made with another key than the address named): 401, silent, waits
  const r = rig({ rows: sixRows(), signWith: 'nobody99' });
  sixOnServer(r);
  await assert.doesNotReject(r.run({ manual: true }));
  assert.deepEqual(r.server.statuses, [401]);
  assert.equal(r.state().fails, 1);
  assert.deepEqual(keys((await r.sync.dress(r.box)).list), [A, B, C, D, E, F]);
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, 1);
});

test('404 without a mailbox: what the server said is forgotten, the chain\'s list shown; the alarm asks again after ten minutes', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  r.server.mode = 'nobox';
  await r.wait(60e3);
  await r.run();
  assert.equal(r.server.calls.length, 2);
  const d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.list), [A, B, C, D, E, F]);
  assert.deepEqual(d.trash, []);
  assert.equal(r.state().fails, 0, 'not a failure: nothing to back off');
  await r.wait(5 * 60e3); await r.run();
  assert.equal(r.server.calls.length, 2);
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, 3, 'the open tab asks a minute later');
  r.server.mode = null;
  await r.wait(ms.NOBOX_WAIT); await r.run();
  assert.equal(r.server.calls.length, 4);
  assert.deepEqual(keys((await r.sync.dress(r.box)).list), [A, F]);
  // suspended (403): silent too, what was shown stays
  r.server.mode = 'suspended';
  await r.wait(60e3); await r.run();
  assert.equal(r.server.calls.length, 5);
  assert.deepEqual(keys((await r.sync.dress(r.box)).list), [A, F]);
});

test('404 with missing ids: nothing was done; those stay in the wallet only, the others go again; listed later, sent then', async () => {
  const Z = idN(26, 3);
  const r = rig({ rows: [...sixRows(), rowOf(Z)] });
  sixOnServer(r);
  await r.sync.mark({ keys: [F, Z], action: 'trash' });
  await r.run({ manual: true });
  const ups = r.server.updates();
  assert.deepEqual(ups.map((c) => c.body.ids), [[F, Z], [F]]);
  assert.equal(r.server.mail.get(F).folder, 'trash');
  assert.deepEqual(r.state().loc[Z], { at: T0, t: true, p: [], x: true });
  let d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.trash).sort(), [B, F, Z].sort(), 'in this wallet\'s Trash all the same');
  await r.wait(60e3); await r.run({ manual: true });
  assert.equal(r.server.updates().length, 2, 'never sent again');
  r.server.put(Z, 'inbox');
  await r.wait(60e3); await r.run({ manual: true });
  await r.wait(60e3); await r.run({ manual: true });
  assert.deepEqual(r.server.updates().at(-1).body.ids, [Z]);
  assert.equal(r.server.mail.get(Z).folder, 'trash');
  d = await r.sync.dress(r.box);
  assert.deepEqual(keys(d.trash).sort(), [B, F, Z].sort());
  r.sync.forget();
});

test('400 with the computer\'s clock off: the server\'s time is used from then on; 409: asked again at once, three in a row wait', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  r.server.skew = 600;
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, 1);
  assert.equal(r.state().skew, 600);
  await r.run({ manual: true });
  assert.equal(r.server.calls.length, 2);
  assert.equal(r.server.calls[1].body.ts, Math.floor(T0 / 1000) + 600);
  assert.deepEqual(keys((await r.sync.dress(r.box)).list), [A, F]);
  const q = rig({ rows: sixRows() });
  sixOnServer(q);
  q.server.mode = 'replay';
  await q.run({ manual: true }); await q.run({ manual: true }); await q.run({ manual: true });
  assert.equal(q.server.calls.length, 3);
  await q.run({ manual: true });
  assert.equal(q.server.calls.length, 3);
  assert.equal(q.state().fails, 3);
});

test('many at once: 500 ids in one update at most, each id once', async () => {
  const rows = Array.from({ length: 501 }, (_, i) => rowOf(idN(i + 100)));
  const r = rig({ rows });
  for (const x of rows) r.server.put(x.k);
  await r.sync.mark({ keys: keys(rows.slice(0, 500)), action: 'trash' });
  await r.sync.mark({ keys: [rows[500].k], action: 'trash' });
  await r.run({ manual: true });
  const ups = r.server.updates();
  assert.deepEqual(ups.map((c) => c.body.ids.length), [500, 1]);
  assert.equal(new Set(ups.flatMap((c) => c.body.ids)).size, 501);
  assert.ok([...r.server.mail.values()].every((x) => x.folder === 'trash'));
  assert.equal((await r.sync.dress(r.box)).list.length, 0);
  r.sync.forget();
});

test('a letter opened in the wallet is read in OysBio Mail too; one read there already sends nothing', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  await r.sync.opened(A);
  await r.sync.opened('nope');
  await r.run({ manual: true });
  assert.equal(r.server.updates().length, 0);
  await r.sync.opened(F);
  await r.run({ manual: true });
  assert.deepEqual(r.server.updates().map((c) => [c.body.action, c.body.ids]), [['read', [F]]]);
  assert.equal(r.server.mail.get(F).read, true);
  r.sync.forget();
});

test('a new password seals the state again; a reset or a new password during a run makes it write nothing', async () => {
  const r = rig({ rows: sixRows() });
  sixOnServer(r);
  await r.run({ manual: true });
  const was = r.state();
  const out = await r.sync.resealed('session-key-1', 'session-key-2');
  assert.deepEqual(Object.keys(out), [r.stateKey]);
  assert.equal(out[r.stateKey].sealedFor, 'session-key-2');
  assert.deepEqual(JSON.parse(out[r.stateKey].box), was);
  assert.deepEqual(await r.sync.resealed('another', 'session-key-2'), {}, 'what another key sealed is left alone');
  // a run under way when the wallet is reset
  for (const how of ['reset', 'password']) {
    const q = rig({ rows: sixRows() });
    sixOnServer(q);
    let open;
    q.server.gate = new Promise((res) => { open = res; });
    const p = q.run({ manual: true });
    await new Promise((res) => setTimeout(res, 30));
    if (how === 'reset') q.sync.forget(); else q.session.set('keyRaw', 'session-key-2');
    q.server.gate = null;
    open();
    await p;
    assert.equal(q.server.calls.length, 1);
    assert.equal(q.state(), null, `${how}: nothing written`);
  }
});

// ======================= the wiring =======================

test('the wiring: one host, one fetch, the signed text only; the background checks every change; the privacy policy says it', () => {
  const sync = read(SRC, 'mail-sync.js'), core = read(SRC, 'core', 'mail-sync.js'), code = (s) => s.replace(/^\s*\/\/.*$/gm, '');
  assert.equal((code(sync).match(/fetch\(/g) || []).length, 1, 'the default fetchFn only');
  assert.match(sync, /fetchFn = \(url, init\) => fetch\(url, init\)/);
  assert.match(sync, /credentials: 'omit', cache: 'no-store', redirect: 'error',/);
  assert.match(sync, /referrerPolicy: 'no-referrer'/);
  assert.deepEqual([...new Set(code(sync).match(/ask\(ms\.[A-Z_]+/g))].sort(), ['ask(ms.SYNC_QUERY', 'ask(ms.SYNC_UPDATE']);
  assert.ok(!/https?:\/\//.test(code(sync)), 'no host of its own');
  assert.equal((code(sync).match(/signMessage\(/g) || []).length, 1);
  assert.match(sync, /ctx\.account\.signMessage\(\{ message: ms\.stateText\(\{ address: ctx\.me, ts, nonce, kind, action, ids \}\) \}\)/);
  assert.match(sync, /address: ctx\.me/);
  assert.ok(!/fetch\(|chrome\.|signMessage|localStorage/.test(code(core)), 'the rules: no network, no key');
  assert.equal(ms.SYNC_SITE, 'https://email.oys.bio');
  // mailKeyText (the mail key) is not this text and is not touched here
  assert.ok(!/mailKeyText/.test(sync + core));
  const bg = read(SRC, 'background.js');
  assert.match(bg, /import \{ makeMailSync \} from '\.\/mail-sync\.js';/);
  assert.match(bg, /async mailMark\(\{ keys, action \} = \{\}\) \{\s+if \(!MAIL_ACTIONS\.includes\(action\)\) throw new Error\('Unknown action\.'\);\s+if \(!Array\.isArray\(keys\) \|\| !keys\.length \|\| keys\.length > MAIL_IDS_MAX \|\| !keys\.every\(\(k\) => typeof k === 'string' && MAIL_ID_RE\.test\(k\)\)\) throw/);
  assert.match(bg, /async mailSyncSet\(\{ on \} = \{\}\) \{\s+return mailSync\.setOn\(on !== false\);/);
  assert.match(bg, /if \(r && r\.message\) await mailSync\.opened\(key\)\.catch\(\(\) => \{\}\);/);
  assert.ok(!/PASSIVE\.add\('mailMark'\)|PASSIVE\.add\('mailSyncSet'\)/.test(bg), 'a change keeps the wallet awake like any click');
  assert.match(bg, /const mailSync = makeMailSync\(\{ L, S, current, sealWithKey, openWithKey, activityTurn, watch, mailRows: \(\) => mail\.list\(\{\}\),/);
  const m = JSON.parse(read(SRC, 'manifest.json'));
  assert.ok(m.host_permissions.includes('https://email.oys.bio/*'));
  assert.deepEqual(m.permissions, ['storage', 'alarms', 'sidePanel']);
  // the popup still talks to the background only (test/csp.test.mjs); its switch is in Settings, Notifications
  const popup = read(SRC, 'popup.js');
  assert.match(popup, /id="al-sync" type="checkbox" role="switch" data-change="alert-sync"\$\{set\.sync !== false \? ' checked' : ''\}/);
  assert.match(popup, /if \(what === 'alert-sync'\) \{\s+const r = await call\('mailSyncSet', \{ on: !!e\.target\.checked \}\);/);
  assert.match(popup, /sends the account's address and a signed request to email\.oys\.bio/);
  const priv = read(ROOT, 'store', 'PRIVACY.md');
  // the store policy names what goes where: a stored row, a sent row, and the switch under Your choices
  assert.match(priv, /\| Email tab, Sync with OysBio Mail \(optional, on by default\): .* \| Extension storage, sealed with the key of your password under a name that is not the address \|/);
  assert.match(priv, /\| Email tab, Sync with OysBio Mail \(optional, on by default; Settings, Notifications\): .*a signature of a text bound to email\.oys\.bio.* \| OysBio Mail \(email\.oys\.bio\), with no cookie \|/);
  assert.match(priv, /^- Stop matching read, starred and deleted email with email\.oys\.bio: Settings, Notifications, Sync with OysBio Mail\.$/m);
});

// ======================= the popup (popup-mail.js) =======================

test('the popup: a menu on every row, Delete with Undo, Select and Select all, the open letter\'s tools; each change one call', async () => {
  const { makeMailUi } = await import('../src/popup-mail.js');
  const esc = text;
  const asText = (o) => new Proxy(o, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { const v = t[k](...a); return isSafeHTML(v) ? String(v) : v; } : t[k]) });
  const me = person('arnold07').low;
  const rows = [rowOf(A), rowOf(B), rowOf(C), rowOf(D, { read: true })];
  let loc = {};
  const dressed = () => ({ on: true, box: 'arnold07', boxHeld: true, err: null, first: false, scanning: false, history: { done: true, pct: 100 }, list: rows, ...ms.overlay(rows, {}, loc) });
  const calls = [];
  let view = { name: 'home' };
  const tick = () => new Promise((res) => setTimeout(res, 20));
  globalThis.document = { getElementById: () => null, querySelector: () => null };
  const h = {
    esc, ic: (n) => html`[${n}]`, rings: () => '', avatar: () => '', head: (t, s) => html`<h1>${t}</h1>${s}`, top: () => '', noteHtml: () => '',
    unreadOf: () => 0, nameOf: () => null, loadInbox: () => {}, render: () => {},
    go: (name, args = {}) => { view = { name, ...args }; },
    call: async (action, args) => {
      calls.push([action, structuredClone(args)]);
      if (action === 'mailMark') for (const k of args.keys) loc = ms.markLocal(loc, k, args.action, undefined, 1);
      return { mail: dressed() };
    },
    st: () => ({ unlocked: true, selected: 0, accounts: [{ address: me }], network: { key: 'mainnet' } }), view: () => view, tab: () => 'mail', allNow: () => false,
  };
  const m = asText(makeMailUi(h));
  const marks = () => calls.filter(([a]) => a === 'mailMark').map(([, x]) => [x.action, x.keys]);
  m.after('home');
  await tick();
  // the menu of a row
  let home = m.homeHtml();
  assert.equal((home.match(/data-act="mail-menu"/g) || []).length, 4);
  assert.match(home, /aria-haspopup="menu" aria-expanded="false"/);
  m.click('mail-menu', { dataset: { key: A } });
  home = m.homeHtml();
  assert.match(home, /aria-expanded="true"/);
  assert.match(home, /<div class="nmenu mail-menu" role="menu"/);
  for (const [what, words] of [['read', 'Mark as read'], ['star', 'Star'], ['trash', 'Delete']]) assert.match(home, new RegExp(`data-do="${what}" data-key="${A}">\\[[a-z]+\\]${words}<`));
  assert.match(home, new RegExp(`data-act="mail-select" data-key="${A}">\\[check\\]Select<`));
  assert.ok(!/data-do="restore"/.test(home));
  assert.equal(m.escape(), true, 'Escape closes it');
  assert.match(m.homeHtml(), /aria-expanded="false"/);
  // Delete: gone at once, Undo for a moment, then back with Undo
  m.click('mail-menu', { dataset: { key: A } });
  m.click('mail-do', { dataset: { key: A, do: 'trash' } });
  home = m.homeHtml();
  assert.ok(!home.includes(`data-key="${A}"`));
  assert.match(home, /data-test="mail-undo"><span class="grow">Moved to Trash<\/span><button class="link" data-act="mail-undo"/);
  assert.match(home, /data-test="mail-trash">Trash \(1\)</);
  assert.equal(m.tabHtml(), 'Email <span class="count new">2</span>');
  await tick();
  assert.deepEqual(marks(), [['trash', [A]]]);
  m.click('mail-undo', { dataset: {} });
  home = m.homeHtml();
  assert.ok(home.includes(`data-key="${A}"`));
  assert.ok(!/data-test="mail-undo"/.test(home));
  await tick();
  assert.deepEqual(marks().at(-1), ['restore', [A]]);
  // Select: from a row's menu on the home, then all, then one call for all
  m.click('mail-select', { dataset: { key: B } });
  assert.equal(view.name, 'mail');
  m.after('mail');
  await tick();
  let list = m.listScreen();
  assert.match(list, /data-test="mail-picked">1 selected</);
  assert.match(list, /role="checkbox" aria-checked="mixed"/);
  assert.ok(!/data-act="mail-menu"/.test(list), 'no row menu while selecting');
  m.click('mail-all', { dataset: {} });
  list = m.listScreen();
  assert.match(list, /data-test="mail-picked">4 selected</);
  assert.match(list, /data-act="mail-all" role="checkbox" aria-checked="true"/);
  m.click('mail-bulk', { dataset: { do: 'read' } });
  await tick();
  assert.deepEqual(marks().at(-1), ['read', [A, B, C, D]]);
  list = m.listScreen();
  assert.match(list, /data-do="unread" aria-label="Mark as unread"/, 'all read now: the tool marks unread');
  m.click('mail-bulk', { dataset: { do: 'trash' } });
  list = m.listScreen();
  assert.match(list, /4 emails moved to Trash/);
  assert.match(list, /data-test="mail-empty"[\s\S]*Deleted email is in Trash\./);
  await tick();
  assert.deepEqual(marks().at(-1), ['trash', [A, B, C, D]]);
  // Trash: its rows, "Move to Inbox" and no Delete in their menus
  m.click('mail-box', { dataset: { box: 'trash' } });
  list = m.listScreen();
  assert.equal((list.match(/data-test="mail-row"/g) || []).length, 4);
  m.click('mail-menu', { dataset: { key: C } });
  list = m.listScreen();
  assert.match(list, new RegExp(`data-do="restore" data-key="${C}">\\[restore\\]Move to Inbox<`));
  assert.ok(!/data-do="trash"/.test(list));
  m.click('mail-do', { dataset: { key: C, do: 'restore' } });
  await tick();
  assert.deepEqual(marks().at(-1), ['restore', [C]]);
  // the open letter: star, unread, delete; deleting goes back to the list
  view = { name: 'mailMsg', back: 'mail', key: C, msg: { ...rowOf(C), text: 'Hi', more: false, from: 'text', att: [], pics: 0, dr: [] } };
  const msg = m.messageScreen();
  assert.match(msg, /<div class="mail-acts">/);
  assert.match(msg, new RegExp(`data-do="star" data-key="${C}" aria-label="Star" title="Star" aria-pressed="false"`));
  assert.match(msg, /data-do="unread"[^>]*aria-label="Mark as unread"/);
  assert.match(msg, /data-do="trash"[^>]*aria-label="Delete"/);
  m.click('mail-do', { dataset: { key: C, do: 'trash' } });
  assert.equal(view.name, 'mail');
  await tick();
  assert.deepEqual(marks().at(-1), ['trash', [C]]);
  // a change the background refuses: said so, and the list as the background has it
  h.call = async (action, args) => { calls.push([action, args]); if (action === 'mailMark') throw new Error('nope'); return { mail: dressed() }; };
  m.click('mail-box', { dataset: { box: 'trash' } });
  m.click('mail-menu', { dataset: { key: D } });
  m.click('mail-do', { dataset: { key: D, do: 'restore' } });
  await tick();
  assert.match(m.listScreen(), /role="alert">That change could not be kept\. Try again\.</);
  m.forget();
  delete globalThis.document;
});
