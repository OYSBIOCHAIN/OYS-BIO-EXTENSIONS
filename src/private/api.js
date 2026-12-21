// The explorer's API, for the chat inside the wallet: what lib/api.js of the app does, without cookies. The answers are read through the
// wallet's host permission for the two explorers; the explorer takes the wallet's own origin for the chat relay only (lib/cross-origin.js).
import { apiBase } from './net.js';

async function call(path, init = {}) {
  const r = await fetch(apiBase() + path, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(init.method === 'POST' ? 120_000 : 30_000), ...init }).catch((e) => {
    throw new Error(e?.name === 'TimeoutError' ? 'The explorer did not answer in time.' : 'The explorer could not be reached.');
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Request failed (${r.status})`), { status: r.status });
  return j;
}
export const api = (path) => call(path);
export const post = (path, body) => call(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
