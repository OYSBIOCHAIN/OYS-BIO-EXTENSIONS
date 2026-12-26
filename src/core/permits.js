// Typed data that gives something away, in words: who may take which token, how much and until when. One line for every
// entry, the dangerous ones first (0.9.2: a batch of seven showed six). Every line is an html`` result of core/safe-html.js (its only
// import), which escapes every value in it: the popup draws what comes back.
import { html, text as esc } from './safe-html.js';

const big = (v) => { try { return v == null || v === '' ? null : BigInt(v); } catch { return null; } };
const MOST = 2n ** 160n - 1n; // Permit2 counts in uint160; a uint256 "without limit" is above it too
const address = (v) => html`<span class="mono wa">${esc(String(v ?? 'unknown').slice(0, 64))}</span>`;
const amount = (v) => { const x = big(v); return x == null ? html`<b>an amount this wallet cannot read</b>` : x >= MOST / 2n ? html`<b>an unlimited amount</b>` : html`<b>${esc(x.toString())}</b> (smallest units)`; };
const DAY = 86400;
export function until(v, now = Date.now() / 1000) {
  const x = Number(v);
  if (v == null || !Number.isFinite(x) || x <= 0 || x > now + 3650 * DAY) return 'without an end date';
  return html`until ${esc(new Date(x * 1000).toISOString().slice(0, 16).replace('T', ' '))} UTC`;
}
const size = (v) => { const x = big(v); return x == null ? MOST : x; };
const list = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]).map((x) => (x && typeof x === 'object' ? x : {}));

/** { lines: [html], more: number } of what a signature gives away; no lines when nothing is known about it. */
// Only the fields that the types name are signed; anything else in the message is decoration and must not choose the words
// (internal review, 21 December 2026, M3: an extra "allowed": false made an unlimited permit read "Takes back the permission").
// Every level is cut to its own type, the structs inside the message too; without types nothing is known.
function only(types, type, v, depth = 0) {
  if (depth > 40 || v == null) return v; // 40: a Seaport BulkOrder tree can be 24 levels deep and its orders sit below
  const arr = /^(.*)\[\d*\]$/.exec(type);
  // every entry: the summary sorts by risk, so an unlimited one at place 1001 is named first all the same (final audit
  // 21 Dec 2026, CL5); the size is bounded by MAX_TYPED
  if (arr) return Array.isArray(v) ? v.map((x) => only(types, arr[1], x, depth + 1)) : undefined;
  const fields = Object.prototype.hasOwnProperty.call(types, type) && Array.isArray(types[type]) ? types[type] : null;
  if (!fields) return typeof v === 'object' ? undefined : v; // a plain value, never an object of a type nobody named
  if (typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out = {};
  for (const f of fields) if (f && typeof f.name === 'string' && Object.prototype.hasOwnProperty.call(v, f.name)) out[f.name] = only(types, String(f.type), v[f.name], depth + 1);
  return out;
}
function signedPart(t) {
  const type = String((t && t.primaryType) || '');
  const types = t && t.types && typeof t.types === 'object' ? t.types : null;
  const m = types ? only(types, type, (t && t.message) || {}) : null;
  return m && typeof m === 'object' ? m : {};
}
// a Seaport amount: from startAmount to endAmount over the life of the order
// which items of a Seaport offer: itemType 0 and 1 are coins and tokens, 2 and 3 one NFT, 4 and 5 any NFT of a group, where
// criteria 0 means any item of the collection (final audit 21 Dec 2026, CI6)
const which = (x) => {
  const t = Number(x.itemType), id = esc(String(x.identifierOrCriteria ?? '?').slice(0, 80));
  if (t === 0 || t === 1) return '';
  if ((t === 4 || t === 5) && big(x.identifierOrCriteria) === 0n) return html`, <b>any item of this collection</b>`;
  if (t === 4 || t === 5) return html`, any item of the group ${id}`;
  if (t === 2 || t === 3) return html`, number ${id}`;
  return html`, number or group ${id}`;
};
const span = (x) => (big(x.startAmount) != null && big(x.startAmount) !== big(x.endAmount) ? html`${amount(x.startAmount)} at the start and ${amount(x.endAmount)} at the end` : amount(x.endAmount));
const orderLines = (m) => [...list(m.offer).map((x) => html`Sells ${span(x)} of ${address(x.token)}${which(x)}.`),
  ...list(m.consideration).map((x) => html`For ${span(x)} of ${big(x.token) === 0n ? 'the coin of the network' : address(x.token)}, paid to ${address(x.recipient)}.`),
  html`The order can be used ${until(m.endTime)}.`];
const leaves = (v, d = 0) => (Array.isArray(v) && d < 30 ? v.flatMap((x) => leaves(x, d + 1)) : v && typeof v === 'object' && !Array.isArray(v) ? [v] : []);
export function permitLines(t, most = 40) {
  const m = signedPart(t), d = (t && t.domain) || {}, type = String((t && t.primaryType) || '');
  let lines = [];
  if (type === 'Permit' && 'allowed' in m) { // the DAI form: no amount, everything or nothing
    lines = [String(m.allowed) === 'true' || m.allowed === 1
      ? html`Lets ${address(m.spender)} spend <b>an unlimited amount</b> of the token ${address(d.verifyingContract)}; the permission has no end date.`
      : html`Takes back the permission of ${address(m.spender)} for the token ${address(d.verifyingContract)}.`];
  } else if (type === 'Permit' && 'spender' in m) {
    lines = [html`Lets ${address(m.spender)} spend ${amount(m.value)} of the token ${address(d.verifyingContract)}. It can be used ${until(m.deadline)}; the permission itself has no end date.`];
  } else if ((type === 'PermitSingle' || type === 'PermitBatch') && m.details) {
    lines = list(m.details).sort((a, b) => (size(b.amount) > size(a.amount) ? 1 : size(b.amount) < size(a.amount) ? -1 : 0))
      .map((x) => html`Lets ${address(m.spender)} take ${amount(x.amount)} of the token ${address(x.token)} ${until(x.expiration)}.`);
  } else if (/^Permit(Batch)?(Witness)?TransferFrom$/.test(type) && m.permitted) {
    lines = list(m.permitted).sort((a, b) => (size(b.amount) > size(a.amount) ? 1 : size(b.amount) < size(a.amount) ? -1 : 0))
      .map((x) => html`Lets ${address(m.spender)} take ${amount(x.amount)} of the token ${address(x.token)} once, ${until(m.deadline)}.`);
  } else if (/^(Transfer|Receive)WithAuthorization$/.test(type)) {
    lines = [html`Sends ${amount(m.value)} of the token ${address(d.verifyingContract)} from ${address(m.from)} to ${address(m.to)}.`];
  } else if (type === 'OrderComponents') {
    lines = orderLines(m);
  } else if (type === 'BulkOrder') { // Seaport: a tree of up to 2^24 orders signed at once; every real order in it gets its words (WC6)
    lines = leaves(m.tree).filter((o) => list(o.offer).length || list(o.consideration).length).flatMap(orderLines);
  } else if (type === 'SafeTx') {
    lines = [html`A transaction of the multisig ${address(d.verifyingContract)}: calls ${address(m.to)} and sends <b>${esc(String(m.value ?? '?').slice(0, 80))}</b> (smallest units of the coin) with it.`,
      ...(String(m.operation ?? '0') !== '0' ? [html`<b>It hands the multisig to the code of that address (delegatecall). That code can take everything.</b>`] : [])];
  }
  return { lines: lines.slice(0, most), more: Math.max(0, lines.length - most) };
}
