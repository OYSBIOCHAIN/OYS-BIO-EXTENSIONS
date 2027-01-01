// The wallet's own list of what it sent. It is shown where no explorer list is read: on networks other than OysBio
// Chain, and on OysBio Chain while its explorer does not answer. An entry is written when the RPC takes the signed transaction,
// which is not yet the network taking it, so it starts as pending and the receipt from the RPC of its network decides. Pure
// functions, no network: background.js passes the read (eth_getTransactionReceipt) in.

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

// ---- the answer to a broadcast (0.10.27) ----
// The answer can be lost although the node took the transaction (a timeout, a dropped connection, a gateway that gave up). What the
// error of eth_sendRawTransaction says:
//   'known'    the node already holds this very transaction
//   'stale'    the nonce is used: by another transaction, or by this one when it came through on an earlier way
//   'refused'  the node looked at it and said no
//   'lost'     nobody said no: it may have been taken. Whatever cannot be told apart counts as lost
const KNOWN = /already known|\bknown transaction|alreadyknown|transaction already (imported|exists)|already in (the )?(mem|tx)?pool/i;
const STALE = /nonce (is )?too low|nonce.{0,40}already (been )?used|oldnonce/i;
const SAID_NO = /insufficient (funds|balance)|underpriced|intrinsic gas|nonce too high|exceeds? .{0,30}(gas|limit|cap|size)|less than block base fee|invalid (sender|signature|chain ?id)|not supported|pool is full|reverted|rate limit|too many requests/i;
const NO_ANSWER = /timed?[ -]?out|deadline|upstream|gateway|unavailable|respon[sd]|connect|socket|network|reset|overload|busy|internal|cancell?ed|abort|\beof\b|try again/i;
export function sendErrorKind(e) {
  let code = null, status = null, text = '';
  for (let x = e, i = 0; x && typeof x === 'object' && i < 10; x = x.cause, i++) {
    if (x.name === 'RpcRequestError') { code = Number(x.code); text = String(x.details || ''); } else if (x.name === 'HttpRequestError') { status = Number(x.status) || null; text = String(x.details || ''); }
  }
  if (KNOWN.test(text)) return 'known';
  if (STALE.test(text)) return 'stale';
  if (SAID_NO.test(text)) return 'refused';
  if (code !== null) return !text || code === -32603 || NO_ANSWER.test(text) ? 'lost' : 'refused';
  return status >= 400 && status < 500 && status !== 408 ? 'refused' : 'lost';
}

// The list with the changes of a look; entries written or removed meanwhile stay as they are.
export function withChanges(list, changes) {
  return (Array.isArray(list) ? list : []).map((e) => (e && changes.has(keyOf(e)) ? { ...e, ...changes.get(keyOf(e)) } : e));
}
