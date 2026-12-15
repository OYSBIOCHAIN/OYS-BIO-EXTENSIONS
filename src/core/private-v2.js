// Private transactions on the OysBio Testnet: has version 2 taken the place of version 1? The private screens of this wallet speak to the
// service of version 1. Once version 2 is open they would only offer what can no longer be taken in, so they lead to the page of version 2
// instead, where this wallet signs (private-guard.js). Version 2 proves on the page; this wallet makes no proofs.
export const V2_PAGE = 'https://app.oys.bio/testnet/shielded';
export const ENDED = 'Version 1 of private transactions has ended, and version 2 runs in the OysBio App. Nothing was signed and nothing was sent.';

// The same rule as in the app (explorer/web/src/lib/private-switch.js): the ledger of version 2 has a first step that is final, so two of
// the three validators signed it. Before that the explorer says { available: false, open: false }, or its service { open: false, final: 0 }.
export const opened = (info) => !!info && info.chainId === 69798 && info.open === true && Number.isSafeInteger(info.final) && info.final >= 1;

// Asks the Testnet explorer. true or false; null: no answer, or one that says nothing.
export async function versionTwo({ explorer, fetchImpl = (...a) => fetch(...a) }) {
  try {
    const r = await fetchImpl(`${explorer}/api/shielded/info`, { credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(4000) });
    const i = r.ok ? await r.json() : null;
    return i && typeof i.open === 'boolean' ? opened(i) : null;
  } catch {
    return null;
  }
}
// What to go by: an answer, and without one what this browser saw last (once open, it stays open). keep: get() and set(yes) of that one
// value. An answer that says no is asked for again after a minute.
export function switchWatch({ explorer, keep, fetchImpl, now = () => Date.now() }) {
  let at = 0, last = null;
  return async () => {
    if (last === false && now() - at < 60_000) return false;
    if (last === true) return true;
    const said = await versionTwo({ explorer, fetchImpl });
    if (said === null) return !!(await keep.get());
    at = now();
    last = said;
    await keep.set(said);
    return said;
  };
}
