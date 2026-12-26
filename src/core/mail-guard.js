// OysBio Mail in the wallet (0.10.21): the two texts of email.oys.bio that a site may have the wallet sign, and nothing like them elsewhere.
//   - The mail key text (mailKeyText, word for word as the OysBio Mail server copy of mail-crypto.mjs writes it): its signature makes the mail keys
//     of an account, which open all its mail. Only email.oys.bio may ask for it, only for the account it names.
//   - The mailbox statement (createText): it ties a mailbox name to the account and to a mail key. Only email.oys.bio may ask for it, only for
//     the account that signs, and background.js also checks that the key it names is this wallet's own mail key (so no page can tie the
//     account to a key somebody else holds).
// Lookalikes (other spaces, letters that look alike, another address) are refused, as for the texts of OysBio Chat (core/chat-guard.js).
// The state text of the Email tab (core/mail-sync.js stateText, 0.10.22) is signed by the wallet itself and never for a site, email.oys.bio
// included: its signature lists the chain keys of all the account's mail and can move up to 500 letters to Trash (audit AJ-1, 26 Dec 2026).
import { hexToString, isHex, stringToHex } from 'viem';
import { squash } from './private-guard.js';
import { mailKeyText, createText } from './mail-crypto.js';

export const MAIL_ORIGINS = ['https://email.oys.bio'];
const MARKS = [squash('OysBio Mail key'), squash('a site that has this signature can read your mail'), squash('OysBio Mail: create my mailbox')];
export const readsAsMailText = (text) => { const t = squash(text); return MARKS.some((m) => t.includes(m)); };
const STATE_MARK = squash('OysBio Mail state');
/** True when a text reads as the state text of the Email tab, lookalikes included (no site may have it signed). */
export const readsAsStateText = (text) => squash(text).includes(STATE_MARK);
export const STATE_REFUSE = 'The wallet signs the OysBio Mail state text by itself, for its Email tab. No site may ask for it: its signature lists all your mail and can move it to Trash. Nothing was signed.';

const CREATE_RE = /^OysBio Mail: create my mailbox\nMailbox: ([a-z0-9]{5,10})@oys\.bio\nAddress: (0x[0-9a-f]{40})\nMail key: (0x[0-9a-f]{64})\nNetwork: OysBio Chain ([1-9][0-9]{0,15})\nIssued: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\n/;
const sameBytes = (data, text) => !isHex(data) || String(data).toLowerCase() === stringToHex(text);

/**
 * personal_sign from a site: null when the text has nothing to do with OysBio Mail, else { refuse } (always for the state text) or
 * { owner, kind: 'key' } / { owner, kind: 'create', name, bundleHash } (owner: the address the text names, lower case).
 */
export function mailTextRequest(data, origin) {
  let text;
  try { text = isHex(data) ? hexToString(data) : String(data); } catch { return null; }
  if (readsAsStateText(text)) return { refuse: STATE_REFUSE }; // for every origin, before the origin check (AJ-1)
  if (!readsAsMailText(text)) return null;
  if (!MAIL_ORIGINS.includes(origin)) return { refuse: 'Only email.oys.bio may ask for the texts of OysBio Mail: their signature opens your mail or creates your mailbox. Nothing was signed.' };
  const notExact = { refuse: 'This is not the text of OysBio Mail word for word. Nothing was signed.' };
  if (text.startsWith('OysBio Mail key\n')) {
    const m = text.match(/\nAddress: (0x[0-9a-f]{40})\n/);
    // byte for byte as well: the decoder drops a leading byte order mark, so a text equal after decoding could still be other bytes
    if (!m || text !== mailKeyText(m[1]) || !sameBytes(data, mailKeyText(m[1]))) return notExact;
    return { owner: m[1], kind: 'key' };
  }
  const c = CREATE_RE.exec(text);
  if (!c) return notExact;
  const issued = Date.parse(c[5]) / 1000, chainId = Number(c[4]);
  let want;
  try { want = createText({ name: c[1], address: c[2], bundleHash: c[3], issued, chainId }); } catch { return notExact; }
  if (text !== want || !sameBytes(data, want)) return notExact;
  return { owner: c[2], kind: 'create', name: c[1], bundleHash: c[3], chainId };
}
