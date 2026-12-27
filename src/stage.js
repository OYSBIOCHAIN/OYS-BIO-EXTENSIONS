// The sign on the ground of the popup (popup.html #stage, drawn by tools/make-stage.mjs, moved by popup.css): a light leaves the
// station when this account sent something and comes in when it received coins. Each transaction gives its sign once, only while
// it is new. The drawing itself needs no script.
export const NEW_FOR = 10 * 60_000;

/** The newest true movement of this account that has not been shown: { kind: 'in' | 'out', id } or null.
 *  sent: the wallet's own list; rows: the explorer's list (null when it did not answer). */
export function movement({ address, network, sent = [], rows = [], seen = [], now = Date.now() }) {
  const me = String(address || '').toLowerCase(), low = (v) => String(v || '').toLowerCase(), all = [];
  const fresh = (at) => Number(at) <= now + 60_000 && now - Number(at) < NEW_FOR;
  for (const t of sent || []) if (t && t.hash && t.network === network && (!t.from || low(t.from) === me) && t.status !== 'failed' && fresh(t.at)) all.push({ kind: 'out', id: low(t.hash), at: Number(t.at) });
  // coins of the network itself only: anyone can make a token that claims to have been sent to you
  for (const r of rows || []) if (r && r.hash && r.kind === 'tx' && r.ok && fresh(r.at) && /^[1-9]\d*$/.test(String(r.value)) && low(r.from) !== low(r.to)) {
    if (low(r.to) === me) all.push({ kind: 'in', id: low(r.hash), at: Number(r.at) });
    else if (low(r.from) === me) all.push({ kind: 'out', id: low(r.hash), at: Number(r.at) });
  }
  const best = all.filter((m) => !seen.includes(m.id)).sort((a, b) => b.at - a.at)[0];
  return best ? { kind: best.kind, id: best.id } : null;
}

const KEY = 'stageSeen';
let off = 0;
/** Shows the sign of the newest movement, once. The hashes shown are kept until the browser closes. */
export async function showMovement(what) {
  const el = document.getElementById('stage');
  if (!el || document.getElementById('app').dataset.screen !== 'home' || document.hidden) return;
  const seen = (await chrome.storage.session.get(KEY).catch(() => ({})))?.[KEY] || [], m = movement({ ...what, seen });
  if (!m) return;
  await chrome.storage.session.set({ [KEY]: [m.id, ...seen].slice(0, 20) }).catch(() => {});
  clearTimeout(off);
  el.dataset.sign = m.kind;
  off = setTimeout(() => { delete el.dataset.sign; }, 3200);
}
