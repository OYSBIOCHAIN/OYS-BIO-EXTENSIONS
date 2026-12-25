// The wallet's own list of what it sent (0.10.20). It is shown where no explorer list is read: on networks other than OysBio
// Chain, and on OysBio Chain while its explorer does not answer. An entry is written when the RPC takes the signed transaction,
// which is not yet the network taking it, so it starts as pending and the receipt from the RPC of its network decides
// (continuous audit 25 Dec 2026, round 2). Pure functions, no network: background.js passes the read
// (eth_getTransactionReceipt) in.

export const LOOK_FOR = 60 * 60 * 1000; // an entry is looked up for an hour after it was sent
export const LOOKS_AT_ONCE = 3; // at most this many receipts in one look (the popup, the alarm of the minute)
const HASH = /^0x[0-9a-fA-F]{64}$/;
const keyOf = (e) => `${e.network}|${String(e.hash).toLowerCase()}`;
const young = (e, now) => now - Number(e.at) < LOOK_FOR;

// What an entry shows:
//   'pending'     sent, no receipt yet, less than an hour ago
//   'confirmed'   in a block, status 1
//   'failed'      in a block, status 0 (reverted): only the network fee was paid
//   'unconfirmed' no receipt within the hour (the network may have dropped it): "Not confirmed", never "Failed"
//   'sent'        written by a wallet before 0.10.20, without a status: shown as it always was, never as pending
export function activityState(e, now = Date.now()) {
  const s = e && e.status;
  if (s === 'confirmed' || s === 'failed') return s;
  if (s === 'pending') return young(e, now) ? 'pending' : 'unconfirmed';
  return 'sent';
}

// What a receipt says: null while there is none (still pending); status 0x0 failed; any other receipt in a block confirmed.
export function receiptState(r) {
  if (!r || typeof r !== 'object' || (r.blockHash == null && r.blockNumber == null)) return null;
  return r.status === '0x0' || r.status === 0 || r.status === 'reverted' ? 'failed' : 'confirmed';
}

// The entries to look up now, newest first: pending ones of the last hour and, once, one that passed its hour without that
// last look (the browser was closed meanwhile). `first` (a hash the popup waits for) goes before the others.
export function dueEntries(list, now = Date.now(), first) {
  const want = String(first || '').toLowerCase();
  const due = (Array.isArray(list) ? list : []).filter((e) => e && e.status === 'pending' && HASH.test(String(e.hash)) && (young(e, now) || !e.late));
  return due.sort((a, b) => (String(b.hash).toLowerCase() === want) - (String(a.hash).toLowerCase() === want) || (Number(b.at) || 0) - (Number(a.at) || 0));
}

// One look: the receipts of at most LOOKS_AT_ONCE due entries, through read(entry), which gives the RPC's answer or throws.
// Gives the changes per entry. An RPC that does not answer leaves the entry pending, except for the one last look after the
// hour, which is then spent (`late`), so nothing is asked again and again.
export async function lookUp(list, read, { now = Date.now(), first } = {}) {
  const changes = new Map();
  await Promise.all(dueEntries(list, now, first).slice(0, LOOKS_AT_ONCE).map(async (e) => {
    let state = null;
    try { state = receiptState(await read(e)); } catch { /* the RPC did not answer: still pending */ }
    if (state) changes.set(keyOf(e), { status: state });
    else if (!young(e, now)) changes.set(keyOf(e), { late: true });
  }));
  return changes;
}

// The list with the changes of a look; entries written or removed meanwhile stay as they are.
export function withChanges(list, changes) {
  return (Array.isArray(list) ? list : []).map((e) => (e && changes.has(keyOf(e)) ? { ...e, ...changes.get(keyOf(e)) } : e));
}
