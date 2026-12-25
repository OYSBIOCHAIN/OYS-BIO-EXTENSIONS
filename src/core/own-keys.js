// The keys of the wallet's own Chat and Private pages, and the one exception for sites, for an address that uses hybrid
// signatures (ECDSA + ML-DSA-44; docs/hybrid-pq-accounts.md section 8.12).
//
// Chat keys, the keys of the private balance (version 2) and the key of the private history (version 1) are all made
// from ONE ECDSA signature (personal_sign form) of a fixed text. The wallet holds the secp256k1 key, so for its own pages
// it makes that signature itself, over the text it rebuilds from the account and the network: never over bytes a page
// hands it. ECDSA here is RFC 6979 (deterministic), so the signature, and every key made from it, is exactly the one of
// the one-signature method that sites use: old messages and notes open as before.
//
// Sites: an enrolled address signs nothing off chain (8.9), except these fixed key texts, word for word, for the
// address itself, and only from the origins that may ask for them at all (core/chat-guard.js CHAT_ORIGINS,
// core/private-guard.js PRIVATE_ORIGIN). No contract checks a signature over these texts (8.11, 8.12): they are
// seeds of keys, checked only off chain. The text that takes a version 1 balance back (claim) is an order, not a
// key text: sites never get it for an enrolled address; the wallet's own Private page still can.
import { chatKeyText } from './chat-guard.js';
import { PRIVATE_CHAIN, shieldedKeyText, claimBackText, privateTyped } from './private-guard.js';
import { historyKeyText } from './private-tx-core.js';

/** The text the wallet signs for its Private page, rebuilt from an accepted historyTextRequest answer. */
export function ownPrivateText(h) {
  if (!h || h.refuse) throw new Error('This is not a text of private transfers. Nothing was signed.');
  if (h.claim) return claimBackText(h.until);
  if (h.shielded) return shieldedKeyText(h.owner, h.chainId, h.number);
  return historyKeyText(h.owner, PRIVATE_CHAIN, h.number);
}

/** The chat key text of the address, as the wallet itself writes it. */
export const ownChatText = (address) => chatKeyText(address);

/** The seed signature over a text the wallet wrote itself (personal_sign form, deterministic). */
export const ownSeed = (account, text) => account.signMessage({ message: text });

/**
 * True when a site's personal_sign is one of the fixed key texts for this very address, already accepted by
 * historyTextRequest (h), chatTextRequest (ct) or mailTextRequest (mt) for the asking origin: the only off-chain signature
 * an enrolled address still gives a site. Anything else (other text, a claim, another address, a refused form) is false.
 * OysBio Mail (audit T-2, 25 Dec 2026): the mail key text is a seed like the chat text; the mailbox statement is checked off
 * chain only (the key record, no contract) and background.js signs it only for this wallet's own mail key. Without them an
 * enrolled address could neither create nor open its mailbox on email.oys.bio.
 */
export function siteKeyTextOnly(h, ct, address, mt = null) {
  const me = String(address || '').toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(me)) return false;
  if ([h, ct, mt].filter(Boolean).length !== 1) return false;
  if (ct && !ct.refuse && ct.owner === me) return true;
  if (h && !h.refuse && !h.claim && h.owner === me) return true;
  if (mt && !mt.refuse && mt.owner === me && (mt.kind === 'key' || mt.kind === 'create')) return true;
  return false;
}

// The private pool unlock (explorer web lib/privacy-core.js keyRequest): one EIP-712 signature whose r and s seed the
// keys of the private pool balance. No contract checks it (the pool checks zero-knowledge proofs), so like the key
// texts above it is a seed, not an order. An enrolled address still gives it, but only the request that
// core/private-guard.js already accepts for everyone: from https://app.oys.bio only, for the Testnet pool, with the pinned
// entrypoint, hash for hash. Without it, a balance put in the pool before enrolment could not be opened again.
/** True when a site's typed data is exactly the private pool unlock that the wallet accepts from that origin. */
export function sitePoolUnlockOnly(typed, origin) {
  let v = null;
  try { v = privateTyped(typed, origin); } catch { return false; }
  return !!(v && !v.refuse && v.kind === 'balance');
}
