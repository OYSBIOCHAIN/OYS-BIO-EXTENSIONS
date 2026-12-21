// The wallet, for its own pages (Private and Chat). The pages of the app ask a wallet through its provider; here the same questions go to the
// background of this extension. The background signs only what these pages may ask for (background.js, "the pages inside the wallet"): the
// fixed key text of version 2, the registration of the private address, the way back of what waits or comes from version 1, a payment to the
// private vault, and for the chat (0.10.0) its fixed key text and the two calls of the chat contract of this network (publish a key, send).
import { reactive } from 'vue';
import { hexToString } from 'viem';
import { NET } from './net.js';
import { NETWORKS as PRIVATE } from './app/lib/private-tx-core.js';

export const wallet = reactive({ account: null, name: '', unlocked: false, exists: true });
// What the page asks the user: { kind: 'unlock' } or { kind: 'confirm', title, lines, note, action }. answer(value) ends it.
export const question = reactive({ open: null, error: '', busy: false });
let settle = null;
const put = (q) => new Promise((resolve) => { if (settle) settle(null); settle = resolve; question.error = ''; question.busy = false; question.open = q; });
export function answer(value) { const s = settle; settle = null; question.open = null; if (s) s(value); }

export async function ui(action, args = {}) {
  let r;
  try { r = await chrome.runtime.sendMessage({ type: 'oys-ui', action, args }); } catch { r = null; }
  if (!r) throw new Error('OysBio Wallet did not answer. Load this page again.');
  if (r.error) throw new Error(r.error);
  return r;
}
// The wallet locks itself some minutes after it was last used. Working on this page is use, and so is a proof that is being made: a long list
// is paid with many of them, one after the other, and a wallet that locks in the middle would close the page and forget the rest of the list.
// Asking for the state is what the background counts; it locks first when the time is already over.
let asked = 0;
export function stay() {
  if (!wallet.unlocked || Date.now() - asked < 20_000) return;
  asked = Date.now();
  ui('pvState').catch(() => {});
}
export async function readState() {
  const s = await ui('pvState');
  Object.assign(wallet, { exists: s.exists, unlocked: s.unlocked, name: s.name || '', account: s.address ? s.address.toLowerCase() : null });
  return s;
}
// locking, unlocking and another account are seen here; the page closes its balance when the account goes
export function follow() {
  let soon = null;
  chrome.storage.onChanged.addListener((c, area) => {
    if (!(area === 'session' && 'vault' in c) && !(area === 'local' && ('selected' in c || 'box' in c))) return;
    if (area === 'session' && !c.vault.newValue) Object.assign(wallet, { account: null, unlocked: false, name: '' }); // locked: at once
    clearTimeout(soon);
    soon = setTimeout(() => readState().catch(() => {}), 50);
  });
}
export async function unlock(password) {
  question.busy = true;
  question.error = '';
  try { await ui('unlock', { password }); await readState(); answer(true); } catch (e) { question.error = e.message; } finally { question.busy = false; }
}

export const hasWallet = () => wallet.exists;
export const restoreAccount = () => readState();
export async function connect() {
  await readState();
  if (!wallet.exists) throw new Error('There is no wallet in this browser yet. Open OysBio Wallet and create one.');
  if (!wallet.unlocked && !(await put({ kind: 'unlock' }))) throw new Error('The wallet is locked.');
  if (!wallet.account) throw new Error('The wallet is locked.');
  return wallet.account;
}
export const ensureChain = async () => NET;

const at = () => ({ network: NET.key, owner: wallet.account });
const isChatText = (hex) => { try { return hexToString(hex).startsWith('OysBio Chat key\n'); } catch { return false; } };
export async function rpcCall(method, params) {
  if (method === 'personal_sign') return (await ui(isChatText(params[0]) ? 'ctText' : 'pvText', { ...at(), owner: params[1], data: params[0] })).signature;
  return (await ui('pvRead', { network: NET.key, method, params })).result;
}
export async function signTypedData(json) {
  const p = await ui('pvOrder', { ...at(), typed: json });
  const address = p.kind === 'address';
  const yes = await put({
    kind: 'confirm', title: address ? 'Open your private address?' : 'Take out what waits?', action: address ? 'Register' : 'Take out',
    lines: [['Account', p.from], ['Network', NET.name], ...(address ? [] : [['Amount', `${p.amount} ${NET.symbol}`], ['Arrives at', 'the same address, in public']])],
    note: address ? 'Others can then pay this account privately. The list of private addresses is public: everybody can see that this account has one, not what it holds. This costs nothing.' : 'The vault pays it to the same address. The payment is public.',
  });
  if (!yes) throw new Error('You cancelled. Nothing was signed.');
  return (await ui('pvOrder', { ...at(), typed: json, sign: true })).signature;
}
// a transaction to the chat contract of this network, or a payment to its private vault: nothing else, also when the explorer names another
// contract (internal review 21 Dec 2026)
const VAULT = String((PRIVATE[NET.chainId] || {}).vault || '').toLowerCase();
export const sendTransaction = (tx) => {
  const to = String(tx.to || '').toLowerCase();
  if (to === NET.chat) return chatTransaction(tx);
  if (VAULT && to === VAULT) return vaultPayment(tx);
  return Promise.reject(new Error('This page sends only to the chat contract and the private vault of this network. Nothing was sent.'));
};
async function chatTransaction({ data, value = 0n }) {
  // the account shown is the one that sends: another account chosen meanwhile is refused (internal review 21 Dec 2026)
  const owner = wallet.account, v = BigInt(value || 0), q = await ui('ctQuote', { network: NET.key, owner, data, value: v.toString() });
  const coins = v > 0n ? `${q.amount} ${NET.symbol}` : '';
  if (!q.enough) throw new Error(`Not enough ${NET.symbol} for ${coins ? 'the amount and ' : ''}the network fee. Nothing was sent.`);
  const key = q.kind === 'key';
  const yes = await put({
    kind: 'confirm', title: key ? 'Publish your chat key?' : q.public ? 'Send a public message?' : 'Send a private message?', action: key ? 'Publish' : coins ? `Send with ${coins}` : 'Send',
    lines: [['From', owner], ...(key ? [] : [['To', q.to]]), ...(coins ? [['Sent with it', coins]] : []), ['Network', NET.name], ['Network fee', `at most ${q.maxFee} ${NET.symbol}`]],
    note: key ? 'Others can then write to this account privately. The key is public; what it locks only your wallet opens.'
      : q.public ? 'Anyone can read a public message on the chain, for good.' : 'The chain shows your address and theirs, never the text: only the two of you can open it.',
  });
  if (!yes) throw new Error('You cancelled. Nothing was sent.');
  return (await ui('ctSend', { network: NET.key, owner, data, value: v.toString(), maxFee: q.maxFee })).hash; // the fee shown bounds it
}
async function vaultPayment({ value }) {
  const owner = wallet.account, q = await ui('pvAddQuote', { ...at(), value: value.toString() });
  if (!q.enough) throw new Error(`Not enough ${NET.symbol} for the amount and the network fee. Nothing was sent.`);
  const yes = await put({
    kind: 'confirm', title: `Add ${q.amount} ${NET.symbol}?`, action: `Add ${q.amount} ${NET.symbol}`,
    lines: [['From', owner], ['To', 'the private vault'], ['Network', NET.name], ['Network fee', `at most ${q.maxFee} ${NET.symbol}`]],
    note: 'Adding is an ordinary transaction: your address and the amount are public.',
  });
  if (!yes) throw new Error('You cancelled. Nothing was sent.');
  return (await ui('pvAdd', { network: NET.key, owner, value: value.toString(), maxFee: q.maxFee })).hash; // the fee shown bounds it (W6)
}
export async function waitForReceipt(hash, { isStopped = () => false } = {}) {
  for (let i = 0; i < 60 && !isStopped(); i++) {
    const r = await rpcCall('eth_getTransactionReceipt', [hash]).catch(() => null);
    if (r) return r;
    await new Promise((x) => setTimeout(x, 2000));
  }
  return null;
}
export const walletError = (e) => String((e && e.message) || e || 'Something went wrong.');
