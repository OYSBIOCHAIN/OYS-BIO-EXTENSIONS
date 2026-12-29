// OysBio Mail state in the wallet: the rules of the sync with email.oys.bio, with no network and no key (the background's
// mail-sync.js asks; the popup's Email tab draws what comes out of here).
//   - The Email tab reads letters from the chain (mail-watch.js). What a letter became in OysBio Mail (read, starred, moved to
//     Trash,
//     deleted) lives on the mail server only. The wallet asks for it with a text the account signs, bound to email.oys.bio, to
//     one
//     address, one time and one random nonce: the signature is good for that one request and for nothing else.
//   - The id of a letter is the same on both sides: "<tx>:<logIndex>" of the Sealed event of its first part (decodeSealed's key,
//     m.k).
//   - What the user changes in the wallet is kept here first (shown at once), then sent; what has not reached the server yet
//     stays and
//     is sent again later. What reached it is the server's from then on: a change made on the web after it wins.

export const SYNC_SITE = 'https://email.oys.bio';
export const SYNC_QUERY = `${SYNC_SITE}/api/wallet-state/query`;
export const SYNC_UPDATE = `${SYNC_SITE}/api/wallet-state/update`;
export const SYNC_ACTIONS = Object.freeze(['read', 'unread', 'trash', 'restore', 'star', 'unstar']);
export const IDS_MAX = 500; // ids in one update
export const ITEMS_MOST = 2500; // entries of one answer read at most (1,000 letters and 1,000 deleted ones are listed)
export const FOLDERS = Object.freeze(['inbox', 'archive', 'spam', 'sent', 'trash']);
export const ID_RE = /^0x[0-9a-f]{64}:(?:0|[1-9][0-9]{0,5})$/;
const ADDR_RE = /^0x[0-9a-f]{40}$/;
const NONCE_RE = /^[0-9a-f]{16,64}$/;
// an action -> the field of the wallet's own changes it sets, and the value
export const FIELD_OF = Object.freeze({ read: ['r', true], unread: ['r', false], trash: ['t', true], restore: ['t', false], star: ['s', true], unstar: ['s', false] });
const ACTION_OF = { r: ['unread', 'read'], t: ['restore', 'trash'], s: ['unstar', 'star'] };
const FIELDS = ['r', 't', 's'];

// the id both sides know a letter by (a kept message of mail-watch.js, or a row of its list)
export const syncIdOf = (m) => (m && typeof m.k === 'string' && ID_RE.test(m.k) ? m.k : null);

// The text the account signs (EIP-191 personal_sign), word for word as the server builds it: six lines joined by \n, no newline at
// the end; an update adds its action and its ids, joined by "," in the order sent. Anything else throws: the wallet signs this text only.
export function stateText({ address, ts, nonce, kind, action, ids }) {
  const a = String(address || '').toLowerCase();
  if (!ADDR_RE.test(a)) throw new Error('mail state: address');
  if (!Number.isSafeInteger(ts) || ts <= 0) throw new Error('mail state: time');
  if (!NONCE_RE.test(String(nonce || ''))) throw new Error('mail state: nonce');
  const lines = ['OysBio Mail state', 'email.oys.bio', a, String(ts), String(nonce), kind];
  if (kind === 'query') return lines.join('\n');
  if (kind !== 'update') throw new Error('mail state: kind');
  if (!SYNC_ACTIONS.includes(action)) throw new Error('mail state: action');
  if (!Array.isArray(ids) || !ids.length || ids.length > IDS_MAX || !ids.every((x) => typeof x === 'string' && ID_RE.test(x))) throw new Error('mail state: ids');
  return [...lines, action, ids.join(',')].join('\n');
}

// 16 random bytes, as 32 hex digits
export function newNonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

// One entry of the server's answer -> { f: folder or null, r: read, s: starred, d: deleted }, or null when it is not one.
function entryOf(x) {
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !ID_RE.test(x.id)) return null;
  if (x.deleted === true) return { f: null, r: true, s: false, d: true };
  if (!FOLDERS.includes(x.folder)) return null;
  return { f: x.folder, r: x.read === true, s: x.starred === true, d: false };
}
// The same id twice is a letter the account sent to itself (its copy in Sent and its copy in the Inbox): one letter, read from its
// Inbox side. A live copy outside Sent counts first, then a deleted one, then the copy in Sent (deleting the Inbox copy hides the letter).
const rankOf = (e) => (e.d ? 1 : e.f === 'sent' ? 0 : 2);

// The answer of a query -> { id: entry } of the ids wanted (a Set; all when not given), or null when the answer is not one.
export function parseState(json, wanted = null) {
  if (!json || typeof json !== 'object' || json.ok !== true || !Array.isArray(json.items)) return null;
  const out = {};
  for (const x of json.items.slice(0, ITEMS_MOST)) {
    const e = entryOf(x);
    if (!e || (wanted && !wanted.has(x.id))) continue;
    const was = Object.prototype.hasOwnProperty.call(out, x.id) ? out[x.id] : null;
    if (!was || rankOf(e) > rankOf(was)) out[x.id] = e;
  }
  return out;
}

// what the server holds for one field of a letter: undefined when it is not known
export function srvValue(s, f) {
  if (!s || s.d) return undefined;
  if (f === 'r') return s.r;
  if (f === 't') return s.f === 'trash';
  if (f === 's') return s.s;
  return undefined;
}

// A letter as the wallet shows it: the chain's message (m.read: opened in the wallet), what the server holds (s), the wallet's own
// changes (l). hidden: not in the list (in Trash, archived, marked spam or deleted in OysBio Mail); trash: shown under Trash.
export function viewOf(m, s, l) {
  const gone = !!(s && (s.d || s.f === 'archive' || s.f === 'spam'));
  const trash = l && typeof l.t === 'boolean' ? l.t : !!(s && s.f === 'trash');
  const read = l && typeof l.r === 'boolean' ? l.r : s && !s.d ? s.r : !!(m && m.read);
  const star = l && typeof l.s === 'boolean' ? l.s : !!(s && !s.d && s.s);
  return { hidden: gone || trash, trash: trash && !gone, gone, read, star };
}

// The rows of the Email tab (mail-watch.js summary list) with the state of OysBio Mail: { list, trash, unread }. i: the place of the
// row among all, so a row moved to Trash and back keeps its place.
export function overlay(rows, srv = {}, loc = {}) {
  const list = [], trash = [];
  (Array.isArray(rows) ? rows : []).forEach((m, i) => {
    const id = syncIdOf(m);
    const v = viewOf(m, id ? srv[id] : null, id ? loc[id] : null);
    const row = { ...m, read: v.read, star: v.star, i };
    if (!v.hidden) list.push(row);
    else if (v.trash) trash.push({ ...row, bin: true });
  });
  return { list, trash, unread: list.filter((m) => !m.read).length };
}

// A change made in the wallet -> the wallet's changes after it. An entry: the fields set (r, t, s), the time, and p: the fields not
// sent yet. Undone before it was sent (back to what the server holds; a letter it did not list is in no Trash and has no star):
// nothing is left to send.
export function markLocal(loc, id, action, s, now) {
  const [f, v] = FIELD_OF[action] || [];
  if (!f || !ID_RE.test(String(id))) return loc;
  const e = { ...(loc[id] || {}), at: now };
  const p = new Set(e.p || []);
  const was = srvValue(s, f) ?? (f === 'r' ? undefined : false);
  if (p.has(f) && was === v) { delete e[f]; p.delete(f); } else { e[f] = v; p.add(f); }
  delete e.x;
  e.p = FIELDS.filter((x) => p.has(x));
  const out = { ...loc };
  if (!e.p.length && FIELDS.every((x) => e[x] === undefined)) delete out[id]; else out[id] = e;
  return out;
}

// What waits to be sent -> [{ action, ids }], at most IDS_MAX ids each, in the order of SYNC_ACTIONS. x: a letter the server said it
// does not hold: kept in this wallet only, never sent again.
export function outboxOf(loc) {
  const by = {};
  for (const [id, e] of Object.entries(loc || {})) {
    if (!e || e.x || !ID_RE.test(id) || !Array.isArray(e.p)) continue;
    for (const f of e.p) if (typeof e[f] === 'boolean') (by[ACTION_OF[f][e[f] ? 1 : 0]] ||= []).push(id);
  }
  const out = [];
  for (const a of SYNC_ACTIONS) {
    const ids = by[a] || [];
    for (let i = 0; i < ids.length; i += IDS_MAX) out.push({ action: a, ids: ids.slice(i, i + IDS_MAX) });
  }
  return out;
}

// An update the server took: the field is sent, unless the user changed it again meanwhile.
export function sentLocal(loc, action, ids) {
  const [f, v] = FIELD_OF[action] || [];
  if (!f) return loc;
  const out = { ...loc };
  for (const id of ids) {
    const e = out[id];
    if (!e || e[f] !== v || !(e.p || []).includes(f)) continue;
    out[id] = { ...e, p: e.p.filter((x) => x !== f) };
  }
  return out;
}

// An update the server refused for letters it does not hold (404 with "missing"): those stay in this wallet only.
export function missingLocal(loc, ids) {
  const out = { ...loc };
  for (const id of ids) if (out[id]) out[id] = { ...out[id], p: [], x: true };
  return out;
}

// A fresh answer of the server -> the wallet's changes that still matter. A field sent before is the server's now (also when it was
// changed on the web since); a field not sent yet stays while it differs from the server. A letter the server did not hold before and
// lists now is sent again what differs. A letter the server does not list keeps what the wallet has.
export function settle(loc, srv) {
  const out = {};
  for (const [id, e] of Object.entries(loc || {})) {
    const s = srv[id];
    if (!s) { out[id] = e; continue; }
    const set = FIELDS.filter((f) => typeof e[f] === 'boolean');
    const keep = (e.x ? set : set.filter((f) => (e.p || []).includes(f))).filter((f) => srvValue(s, f) !== e[f]);
    if (!keep.length) continue;
    const n = { at: e.at, p: keep };
    for (const f of keep) n[f] = e[f];
    out[id] = n;
  }
  return out;
}

// The wallet's changes kept: the letters still in the Email tab, and others for KEEP_DAYS; LOC_MOST at most, the newest first.
export const KEEP_DAYS = 14, LOC_MOST = 500;
export function prune(loc, live, now) {
  const all = Object.entries(loc || {}).filter(([id, e]) => e && ID_RE.test(id) && (live.has(id) || now - Number(e.at || 0) < KEEP_DAYS * 86400_000));
  if (all.length > LOC_MOST) all.sort((a, b) => Number(b[1].at || 0) - Number(a[1].at || 0));
  return Object.fromEntries(all.slice(0, LOC_MOST));
}

// An answer of email.oys.bio -> what it means for the wallet. 404 with "missing" (an update, nothing done): those ids; 404 alone: no
// mailbox; 403: a suspended mailbox; 409: the nonce was used; 400: mostly the computer's clock; 401: a signature it did not take;
// 429: too many requests.
export function outcomeOf(status, json) {
  if (status === 200) return json && json.ok === true ? 'ok' : 'fail';
  if (status === 404) return json && Array.isArray(json.missing) && json.missing.length ? 'missing' : 'nobox';
  return { 400: 'clock', 401: 'refused', 403: 'suspended', 409: 'replay', 429: 'busy' }[status] || 'fail';
}

// the wait before the next request after `fails` failures in a row: a minute, doubled each time, half an hour at most; 429 at least 2 min
export const WAIT_FIRST = 60_000, WAIT_MOST = 30 * 60_000, NOBOX_WAIT = 10 * 60_000;
export function waitOf(fails, outcome) {
  const w = Math.min(WAIT_MOST, WAIT_FIRST * 2 ** Math.max(0, Math.min(5, fails - 1)));
  return outcome === 'busy' ? Math.max(2 * WAIT_FIRST, w) : w;
}

// The computer's clock against the server's (the Date of its answer), in seconds, when they are more than two minutes apart; else 0.
export function skewOf(dateHeader, now) {
  const t = Date.parse(String(dateHeader || ''));
  if (!Number.isFinite(t)) return 0;
  const d = Math.round((t - now) / 1000);
  return Math.abs(d) > 120 && Math.abs(d) < 400 * 86400 ? d : 0;
}
