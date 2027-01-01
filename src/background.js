import { createPublicClient, http, keccak256, formatEther, parseEther, parseUnits, isAddress, getAddress, isHex, hexToBigInt, hexToString, stringToHex, encodeFunctionData, decodeFunctionData, parseEventLogs, erc20Abi, toHex } from 'viem';
import { QUANTUM_NETWORKS, CREATEX, CREATEX_ABI, VAULT_ABI, VAULT_VERSION, createxSalt, vaultOf, keyHash, messageHash, sign, proves, journalOf, journalCheck, journalAdd, journalPrune, derivationsFor, VAULT_V2, v2Reference, v2CodeProblem, dryRun, dryRunVerdict, callDataCheck, tokenSaidNo, findPublished, LOOKUP_RPC_BATCH } from './core/quantum.js';
import { feeMoved, priceMoved } from './core/fee-cap.js';
import { createBox, openBox, resealBox, sealWithKey, openWithKey, needsUpgrade } from './core/vault.js';
import { newMnemonic, cleanMnemonic, cleanKey, newVault, newKeyVault, signerOf, hdSourceOf, publicAccounts, walletsOf, addHdAccount, addPhrase, addKeyAccount, renameAccount, renameWallet, cleanName } from './core/accounts.js';
import { decryptKeystore } from './core/keystore.js';
import { NETWORKS, networkById, networkByKey, allNetworks, chainHex, chainOf, checkCustomNetwork, checkRpcUrl, MAX_CUSTOM } from './core/networks.js';
import { allViewNetworks } from './core/all-networks.js';
import { combinedOys, planSend, maxSend } from './core/combined.js';
import { swapRecipient } from './core/own-vault.js';
import { tokenInfo, portfolio, activity, erc20Transfer, nftTransfer, erc1155Transfer, erc1155Abi, nftMedia, describeCall, approvals, revokeCall } from './core/assets.js';
import { activityState, lookUp, sendErrorKind, withChanges } from './core/activity-status.js';
import { dexInfo, quoteSwap, swapTxs, MAX_IMPACT } from './core/dex.js';
import { privateInfo } from './core/private.js';
import { bridgeInfo, bridgeRoutes, bridgePrepare, bridgeStatus, bridgeTrackUrl, BRIDGE_TERMINAL } from './core/bridge.js';
import { usdPrices } from './core/smart-bridge.js';
import { api as mainnetApi } from './core/api.js';
import { makeLine, showHidden, signInProblem, readTyped, describeLocal, wholeBytes } from './core/requests.js';
import { siteAccounts, isLegacy, isAllowed, allow, bindLegacy, sitesFor } from './core/sites.js';
import { privateClient } from './core/private-tx.js';
import { ENDED as PRIVATE_ENDED, switchWatch } from './core/private-v2.js';
import { PRIVATE_NET, PRIVATE_ORIGIN, isVault, isMainnetVault, historyTextRequest, privateTyped, pagePrivateSend, checkRecipients } from './core/private-guard.js';
import { VAULT as PRIVATE_VAULT, NETWORKS as PRIVATE_NETWORKS, LIMITS as PRIVATE_LIMITS, recipientProblem, amountProblem, formatAmount } from './core/private-tx-core.js';
import MARKET from './core/market-assets.json';
import { CHAT, chatKeyText, chatTextRequest, chatCall } from './core/chat-guard.js';
import { makeWatch } from './watch.js';
import { makeMailWatch } from './mail-watch.js';
import { makeMailSync } from './mail-sync.js';
import { SYNC_ACTIONS as MAIL_ACTIONS, ID_RE as MAIL_ID_RE, IDS_MAX as MAIL_IDS_MAX } from './core/mail-sync.js';
import { mailTextRequest } from './core/mail-guard.js';
import { payTxOf } from './core/pay.js';
import { PQ_NETWORKS, pqOn, pqGateOpen, pqKeyCache, PQ_LABEL, PQ_DETAIL, readPQAccount, pqView, enrolProblem, mustRefuseSignature, typedDecision, keyVersionOf, enrolText, rotateText, refusalText, safeText, statusLine, CLOSED_TEXT, IMPORTED_TEXT, NEVER_ENROL_TEXT, neverEnrol, about } from './core/pq-account.js';
import { pqKey, ecdsaKey, signPQTx, addressOf, pqExtraGas, PQ_SIGNATURE_SIZE } from './core/pqtx.js';
import { keysFrom } from './private/app/lib/chat-crypto.js';
import { ownPrivateText, ownChatText, ownSeed, siteKeyTextOnly, sitePoolUnlockOnly } from './core/own-keys.js';
import { normalizeName, isValidName, parseNameInput, namesTypedData, nameCommitment, newSecret, nameTokenId, mineCommitPow, COMMIT_BLOCKS } from './core/names.js';
import { NAMES_RELEASE_ABI, PQ_NAMES_RELAY_TEXT } from './core/pq-names.js';
import { namesOf, namesTyped, NAMES_READ_ABI, NAMES_WRITE_ABI, NAME_STATUS, nameCallNote, shownExpiry, isPermanentExpiry, commitWorkOf, namesV15, namesV16, isRemintSameBlock, notRegistrantText, RELAY_TRIES } from './core/names-net.js';

// Hybrid signatures (ECDSA + ML-DSA-44), 0.10.15: in every build, behind a runtime gate (core/pq-account.js pqGateOpen):
// only on the OysBio Testnet and Mainnet, only with the pinned genesis block, only when the node says the fork is active.
const L = chrome.storage.local;
const S = chrome.storage.session;
const AUTO_LOCK_DEFAULT = 15;
const AUTO_LOCK_CHOICES = [1, 5, 15, 30, 60, 240];
const ALL_WAIT = 6000; // the all-networks view waits this long for each network (0.10.7)
const priceCache = { at: 0, body: null };
const MAX_PENDING_PER_SITE = 3;
const MAX_ACTIVITY = 50;

const rpcError = (code, message) => ({ error: { code, message } });
const E = {
  rejected: () => rpcError(4001, 'You rejected the request in OysBio Wallet.'),
  unauthorized: () => rpcError(4100, 'This site is not connected to OysBio Wallet. Call eth_requestAccounts first.'),
  unsupported: (m) => rpcError(4200, `OysBio Wallet does not support ${m}.`),
  chain: () => rpcError(4902, 'Unrecognized chain. Add it first (wallet_addEthereumChain), or add it in OysBio Wallet under Settings, Networks.'),
  params: (m) => rpcError(-32602, m),
  internal: (m) => rpcError(-32603, m),
  busy: () => rpcError(-32002, 'A request from this site is already waiting in OysBio Wallet.'),
};

async function local() {
  const d = await L.get(['box', 'network', 'selected', 'sites', 'activity', 'tokens', 'autoLock', 'approvals', 'customNetworks', 'rpcOverrides', 'fiat', 'allView']);
  const customNetworks = Array.isArray(d.customNetworks) ? d.customNetworks : [];
  const rpcOverrides = d.rpcOverrides && typeof d.rpcOverrides === 'object' ? d.rpcOverrides : {};
  return {
    autoLock: AUTO_LOCK_CHOICES.includes(d.autoLock) ? d.autoLock : AUTO_LOCK_DEFAULT, approvals: d.approvals || {}, tokens: d.tokens || {}, box: d.box || null,
    fiat: MARKET.fiats.some((f) => f.code === d.fiat) ? d.fiat : 'usd', allView: d.allView === true,
    network: networkByKey(d.network, customNetworks, rpcOverrides) ? d.network : 'mainnet', selected: d.selected || 0, sites: d.sites || {}, activity: d.activity || [], customNetworks, rpcOverrides,
  };
}
async function session() {
  const d = await S.get(['vault', 'keyRaw', 'pending', 'touched', 'windowId']);
  return { vault: d.vault || null, keyRaw: d.keyRaw || null, pending: d.pending || {}, touched: d.touched || 0, windowId: d.windowId || null };
}
const touch = () => S.set({ touched: Date.now() });
// content scripts have no business in the wallet's storage, not even in the locked box (0.9.2)
if (L.setAccessLevel) L.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch(() => {});

// The list of waiting requests is read and written by one at a time, and a request that is being carried out is marked
// before the first step (0.9.2): it cannot be confirmed a second time from another window, closing the window does not
// answer "rejected" for something that was sent, and a request that comes in meanwhile is not lost.
const inLine = makeLine();
const atWork = new Set(); // the requests this worker is carrying out now
const isWorking = (id, p) => !!p.working || atWork.has(id);
// the network in use, with the RPC the user set for it
const netOf = (l) => networkByKey(l.network, l.customNetworks, l.rpcOverrides) || NETWORKS.mainnet;
const net = async () => netOf(await local());
const reader = (n) => createPublicClient({ chain: chainOf(n), transport: http(n.rpc) });
// the bridge between chains: what it offers, kept for a minute
let bridgeCache = { info: null, at: 0 };
// the market prices the bridge compares a route with; without them the checks that need one say less, never more
const bridgePrices = () => uiActions.prices().then(usdPrices).catch(() => usdPrices(null));

// Past the auto-lock time the vault is locked here, when it would be used, whether or not the alarm ran.
const idleTooLong = (l, s) => !!s.vault && Date.now() - (s.touched || 0) > l.autoLock * 60000;
async function lockIfIdle() {
  const [l, s] = await Promise.all([local(), session()]);
  if (idleTooLong(l, s)) await lock();
}

// goes up with every lock and reset: what was started before one makes no key after it (0.10.27), so nothing of the recovery phrase
// comes back into memory while the wallet is locked
let locks = 0;
const stillOpen = (at) => { if (at !== locks) throw new Error('Unlock the wallet first.'); };
async function current() {
  const at = locks;
  const [l, s] = await Promise.all([local(), session()]);
  if (idleTooLong(l, s)) {
    await lock();
    return { l, s: { ...s, vault: null, keyRaw: null }, account: null, address: null };
  }
  if (!s.vault) return { l, s, account: null, address: null };
  const i = Math.min(l.selected, s.vault.accounts.length - 1);
  const account = signerOf(s.vault, i);
  Object.defineProperty(account, 'oysPq', { value: hdSourceOf(s.vault, i), enumerable: false });
  for (const x of [account, s.vault]) Object.defineProperty(x, 'oysAt', { value: at, enumerable: false });
  return { l, s, account, address: account.address, index: i };
}

async function broadcast(event, data) {
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'oys-event', event, data }).catch(() => {});
}

async function lock() {
  locks++;
  quantumCache.clear();
  priv.clear();
  pqKeys.clear();
  await S.remove(['vault', 'keyRaw']);
  await broadcast('accountsChanged', null);
}

// every write of the box (a change of the vault, the first wallet, the upgrade at unlock, a new password) waits for the one before
// it, so a box and the session key never come from two different writes
let boxQueue = Promise.resolve();
function boxTurn(fn) {
  const run = boxQueue.then(fn);
  boxQueue = run.catch(() => {});
  return run;
}

// A change of the vault: read, changed and sealed in one turn. Read outside of it, the vault could be older than what another
// window writes meanwhile, and that window's account or key would be gone. change(vault) returns the answer; when it returns
// `selected`, that account becomes the selected one. A change that throws writes nothing.
function changeVault(change, locked = 'Unlock the wallet first.') {
  return boxTurn(async () => {
    const [l, s] = await Promise.all([local(), session()]);
    if (!s.vault || !s.keyRaw) throw new Error(locked);
    const out = change(s.vault);
    await L.set({ box: await resealBox(s.keyRaw, l.box, s.vault), ...(Number.isInteger(out.selected) ? { selected: out.selected } : {}) });
    // locked meanwhile: the change is in the box, and the session stays empty
    if ((await session()).keyRaw === s.keyRaw) await S.set({ vault: s.vault });
    return out;
  });
}

async function viewState() {
  const [l, s] = await Promise.all([local(), session()]);
  const n = netOf(l);
  return {
    hasWallet: !!l.box, unlocked: !!s.vault, network: n, networks: allNetworks(l.customNetworks, l.rpcOverrides),
    // allView: the popup's home shows every network (0.10.7); display only, sites and eth_chainId keep `network`
    allView: l.allView, autoLock: l.autoLock, autoLockChoices: AUTO_LOCK_CHOICES, version: chrome.runtime.getManifest().version, fiat: l.fiat,
    locksAt: s.vault ? s.touched + l.autoLock * 60000 : null,
    accounts: s.vault ? publicAccounts(s.vault) : [], wallets: s.vault ? walletsOf(s.vault) : [], selected: s.vault ? Math.min(l.selected, s.vault.accounts.length - 1) : 0,
    // the sites connected for the selected account
    sites: sitesFor(l.sites, s.vault ? publicAccounts(s.vault)[Math.min(l.selected, s.vault.accounts.length - 1)].address : null), activity: l.activity.filter((a) => a.network === l.network),
    pending: Object.entries(s.pending).filter(([id]) => !atWork.has(id)).map(([id, p]) => ({ id, kind: p.kind, origin: p.origin, payload: p.payload, at: p.at, lost: !!p.working })),
  };
}

// The wallet's own list of what it sent, one write at a time: a look at the receipts never drops an entry written meanwhile.
let activityQueue = Promise.resolve();
function activityTurn(fn) {
  const run = activityQueue.then(fn);
  activityQueue = run.catch(() => {});
  return run;
}
// written when the RPC takes the signed transaction, which is not yet the network taking it: pending until the receipt of
// its network says more (0.10.20, core/activity-status.js)
function recordActivity(entry) {
  return activityTurn(async () => {
    const l = await local();
    await L.set({ activity: [{ ...entry, status: 'pending' }, ...l.activity].slice(0, MAX_ACTIVITY) });
  });
}
// A look at the receipts of pending entries: an hour after each send, three at a time (core/activity-status.js), through the
// RPC of the entry's own network, with a short wait and no retries. One look at a time; nothing else is read or sent.
const RECEIPT_WAIT = 8000;
let activityLook = null;
function lookActivity(first) {
  activityLook = activityLook || (async () => {
    const l = await local();
    const changes = await lookUp(l.activity, (e) => {
      const n = networkByKey(e.network, l.customNetworks, l.rpcOverrides);
      if (!n) throw new Error('This network is no longer in the wallet.');
      return createPublicClient({ chain: chainOf(n), transport: http(n.rpc, { timeout: RECEIPT_WAIT, retryCount: 0 }) }).request({ method: 'eth_getTransactionReceipt', params: [e.hash] });
    }, { first });
    if (changes.size) await activityTurn(async () => L.set({ activity: withChanges((await local()).activity, changes) }));
  })().finally(() => { activityLook = null; });
  return activityLook;
}

// An RPC must answer, and with the chain id of the network it is set for, before the wallet uses it.
async function checkRpcChain(url, id) {
  let got;
  try {
    got = await createPublicClient({ transport: http(url, { timeout: 8000, retryCount: 0 }) }).getChainId();
  } catch {
    throw new Error('This RPC does not answer. Check the address, or try another RPC.');
  }
  if (got !== id) throw new Error(`This RPC serves chain ${got}, not ${id}.`);
}

const GAS_MARGIN_PERCENT = 30n;
// a gas given by the caller is for a plain (ECDSA) transaction: an account with hybrid signatures sends it as type 0x50,
// which pays one ML-DSA-44 signature more (pqExtraFor), so every fee shown counts that too. The node's own estimate
// (eth_estimateGas from the account) already counts it.
async function gasFor(n, from, tx) {
  if (tx.gas) return BigInt(tx.gas) + (await pqExtraFor(n, from));
  return plainGas(n, from, tx);
}
async function plainGas(n, from, tx) {
  if (tx.gas) return BigInt(tx.gas);
  const est = await reader(n).estimateGas({ account: from, to: tx.to, value: tx.value, data: tx.data });
  return tx.data && tx.data !== '0x' ? est + (est * GAS_MARGIN_PERCENT) / 100n : est;
}

// The network the user reviewed in the popup. A connected site may switch the wallet's network at any moment
// (wallet_switchEthereumChain), so a transfer reviewed on one network could otherwise be signed on another: 0.5 BNB reviewed, 0.5
// ETH sent.
function reviewedNet(l, args, required) {
  const n = netOf(l);
  const want = args && typeof args.network === 'string' ? args.network : '';
  if (!want && required) throw new Error('Review again: this screen did not say which network it was for. Nothing was sent.');
  if (want && want !== n.key) throw new Error(`The wallet switched to ${n.name} while you were reviewing. Nothing was sent. Review again on ${n.name}.`);
  return n;
}

// the price of gas now: EIP-1559 where the network has it, else the plain price
async function feesOf(n) {
  const c = reader(n);
  try {
    const f = await c.estimateFeesPerGas();
    if (f && f.maxFeePerGas) return { maxFeePerGas: f.maxFeePerGas, maxPriorityFeePerGas: f.maxPriorityFeePerGas };
    if (f && f.gasPrice) return { gasPrice: f.gasPrice };
  } catch { /* a network without a base fee */ }
  return { gasPrice: await c.getGasPrice() };
}

// shown: the most the review said the network fee can be (in coins). Prices move between the review and the click, but more than
// 1.25 times the shown fee is never signed: the user looks at the new one first. at: the price of one unit of gas (wei) when the
// screen was opened, for the paths that cannot show a whole fee before (an approval first, a fee that could not be estimated,
// swap, revoke): more than 1.25 times that price is never signed either.
class FeeMoved extends Error {}
const perGas = (fees) => fees.maxFeePerGas || fees.gasPrice || 0n;
const priceAt = async (n) => perGas(await feesOf(n)).toString();
const shownWei = (wei) => (/^\d{1,40}$/.test(String(wei ?? '')) ? formatEther(BigInt(wei)) : undefined);
// ---- handing a signed transaction to the network (0.10.27) ----
// The answer to eth_sendRawTransaction can be lost although the node took the transaction. An error alone would hide a payment that
// is on its way, and the next try would pay again. So the node is asked for the hash, which is worked out here from the signed bytes:
//   it has the transaction         -> sent, like any other
//   it said no                     -> its error, nothing was sent
//   nobody can tell                -> SentUnsure: written to Activity as pending, with words that never say "nothing was sent"
// A site gets the hash in the last case too: a hash is a promise to look for the receipt, never a success, while an error makes a
// site offer to pay again. The user is told in the wallet's own window. Nothing is sent a second time by itself.
class SentUnsure extends Error {
  constructor(n, hash, text, title) {
    super(text || `The network did not answer, so this transaction may have been sent (${hash.slice(0, 10)}…). It is in Activity as pending: look there before you send it again, or it could be paid twice.`);
    this.hash = hash;
    this.unsure = { hash, network: n.key, ...(title ? { title } : {}) };
  }
}
// for a caller that goes on with the hash: .catch(orUnsure(box)) gives it and keeps the error in box.unsure
const orUnsure = (box) => (e) => { if (!(e instanceof SentUnsure)) throw e; box.unsure = e; return e.hash; };
// an approval before a swap or a bridge transfer: nothing else was sent yet
const approvalSent = (n, sending, not) => sending.catch((e) => { throw e instanceof SentUnsure ? new SentUnsure(n, e.hash, `The network did not answer, so the approval may have been sent (${e.hash.slice(0, 10)}…). ${not} The approval is in Activity as pending: wait a minute before you try again.`) : e; });
// whether the node has the transaction: true, false, or null when it answered none of the questions
async function nodeHas(n, hash, tries) {
  const c = createPublicClient({ chain: chainOf(n), transport: http(n.rpc, { timeout: 4000, retryCount: 0 }) });
  let said = null;
  for (let i = 0; i < tries; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1000));
    try {
      const t = await c.request({ method: 'eth_getTransactionByHash', params: [hash] });
      if (t && same(t.hash, hash)) return true;
      said = false;
    } catch { /* no answer */ }
  }
  return said;
}
async function handOver(n, c, { raw, hash }, entry) {
  let unsure = false;
  try {
    await c.request({ method: 'eth_sendRawTransaction', params: [raw] }, { retryCount: 0 });
  } catch (e) {
    const kind = sendErrorKind(e);
    if (kind !== 'known') {
      const has = await nodeHas(n, hash, kind === 'refused' ? 1 : 3);
      if (!has && (kind === 'refused' || (kind === 'stale' && has === false))) throw e;
      unsure = !has;
    }
  }
  // it is out, or may be: a list that cannot be written must not turn that into an error
  await recordActivity({ hash, network: n.key, ...entry, at: Date.now(), ...(unsure ? { unsure: true } : {}) }).catch(() => {});
  if (unsure) throw new SentUnsure(n, hash);
  return hash;
}
const entryOf = (account, tx, call) => ({ from: account.address, to: tx.to || null, value: (tx.value || 0n).toString(), data: !!(tx.data && tx.data !== '0x') || !!call });

// Every field of the transaction is filled here and it is signed in this browser: the RPC gets only the signed bytes
// (eth_sendRawTransaction). An RPC that fills it (eth_fillTransaction, as viem's sendTransaction asks) would see the calldata
// before the broadcast (for a quantum vault, the real one-time signature), and its answer would replace the gas, the fees, the
// nonce and the chain id after the fee cap check.
async function sendFrom(account, n, txIn, shown, at) {
  const { approval, ...tx } = txIn;
  if (await pqEnrolledSender(account, n)) return pqSend(account, n, tx, {}, shown, at);
  const c = reader(n);
  const [gas, fees] = await Promise.all([plainGas(n, account.address, tx), feesOf(n)]);
  if (/^\d{1,30}(\.\d{1,18})?$/.test(String(shown ?? ''))) {
    const most = gas * perGas(fees);
    if (feeMoved(most, parseEther(String(shown)))) throw new FeeMoved(`The network fee went up while you were looking: now at most ${formatEther(most)} ${n.symbol}. Nothing was sent. Look at it again.`);
  } else if (/^\d{1,40}$/.test(String(at ?? '')) && BigInt(at) > 0n && priceMoved(perGas(fees), at)) {
    throw new FeeMoved(`The price of gas went up while you were looking: now at most ${formatEther(gas * perGas(fees))} ${n.symbol} for this transaction. Nothing was sent. Look at it again.`);
  }
  const nonce = await c.getTransactionCount({ address: account.address, blockTag: 'pending' });
  const signed = await account.signTransaction({
    to: tx.to, data: tx.data, value: tx.value, gas, nonce, chainId: n.id,
    ...(fees.maxFeePerGas ? { type: 'eip1559', maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas } : { type: 'legacy', gasPrice: fees.gasPrice }),
  });
  // the hash is worked out here: an RPC cannot make the wallet record another transaction
  return handOver(n, c, { raw: signed, hash: keccak256(signed) }, entryOf(account, tx));
}

// a swap: the gas of its transactions is fixed (core/dex.js), so the price the review showed bounds the fee; without one nothing is sent
function needShownPrice(at) {
  if (!/^\d{1,40}$/.test(String(at ?? '')) || BigInt(at) <= 0n) throw new Error('Review the network fee first. Nothing was sent.');
  return String(at);
}
// a page action that sends (pvAdd, ctSend, privateAdd) needs the fee its page showed; without it, nothing is sent
const SHOWN_FEE = /^\d{1,30}(\.\d{1,18})?$/;
function needShownFee(maxFee) {
  if (!SHOWN_FEE.test(String(maxFee ?? ''))) throw new Error('Review the network fee first. Nothing was sent.');
  return String(maxFee);
}
// ---- hybrid signatures (0.10.15: Testnet and Mainnet, each only once its fork is active) ----
// The answer of oys_pqAccount per network, RPC and address, for 20 seconds; dropped after the wallet's own enrolment or rotation.
const pqCache = new Map();
const PQ_TTL = 20000;
const pqCacheKey = (n, address) => `${n.key}|${n.rpc}|${String(address).toLowerCase()}`;
async function pqInfoOf(n, address, fresh = false) {
  const k = pqCacheKey(n, address);
  const hit = pqCache.get(k);
  if (!fresh && hit && Date.now() - hit.at < PQ_TTL) return hit.info;
  let raw;
  try {
    raw = await reader(n).request({ method: 'oys_pqAccount', params: [getAddress(address), 'latest'] });
  } catch (e) {
    // a node without the method has no hybrid accounts
    // only the answer of a node that lacks the method: 'header not found' or 'missing trie node' is a failed read, not 'no hybrid
    // accounts', and is never kept as an answer
    if (e && (e.code === -32601 || /method\b.*(does not exist|is not available|not found)/i.test(String(e.details || e.message || '').slice(0, 400)))) raw = null;
    else throw e;
  }
  const info = raw == null ? null : readPQAccount(raw, address);
  pqCache.set(k, { at: Date.now(), info });
  return info;
}
// the genesis block the wallet knows for this network: a restarted network is refused (keys are bound to it)
const pqGenesisSeen = new Map();
async function pqGenesis(n, c) {
  const pin = PQ_NETWORKS[n.key].genesis.toLowerCase();
  const seen = `${n.key}|${n.rpc}`;
  if (pqGenesisSeen.get(seen) === pin) return;
  const b = await c.request({ method: 'eth_getBlockByNumber', params: ['0x0', false] });
  const got = String(b && b.hash).toLowerCase();
  if (got !== pin) throw new Error(`${n.name} reports another genesis block than this wallet knows (${got.slice(0, 10)}…). Hybrid signatures wait for a wallet update. Nothing was signed.`);
  pqGenesisSeen.set(seen, pin);
}
// The runtime gate (core/pq-account.js pqGateOpen): the node's answer for the address when the network is listed, its
// RPC reports the pinned genesis and the fork is active; null otherwise, and null when anything cannot be read.
async function pqGate(n, address) {
  if (!pqOn(n) || !address) return null;
  try {
    await pqGenesis(n, reader(n));
    const info = await pqInfoOf(n, address);
    return pqGateOpen(n, pqGenesisSeen.get(`${n.key}|${n.rpc}`), info) ? info : null;
  } catch {
    return null;
  }
}
// true when the account is enrolled and the gate is open (the vault rows and the home line follow this)
async function pqHybridHere(n, address) {
  const info = await pqGate(n, address);
  return !!(info && info.enrolled);
}
// the gas one ML-DSA-44 signature adds to a transaction of an enrolled sender (2,420 bytes + the check: 46,720)
const PQ_DUMMY_SIG = `0x${'ff'.repeat(PQ_SIGNATURE_SIZE)}`;
const PQ_USE_GAS = pqExtraGas({ pqSignature: PQ_DUMMY_SIG });
async function pqExtraFor(n, from) {
  return from && (await pqEnrolledSender({ address: from }, n)) ? PQ_USE_GAS : 0n;
}
// the keys made from the phrase, once per unlock (lock() clears them): keyVersionOf otherwise made up to 16 keys per send
const pqKeys = pqKeyCache();
// true when the account is enrolled on this network: what it sends must then carry both signatures. A failed read is
// "no": a plain transaction from an enrolled address is refused by the node itself, so nothing is lost by trying.
async function pqEnrolledSender(account, n) {
  if (!pqOn(n)) return false;
  try {
    const info = await pqInfoOf(n, account.address);
    return mustRefuseSignature(info);
  } catch {
    return false;
  }
}
// the same, for a site's signature request. When the node does not answer, the wallet asks as usual: the precompile of
// the node refuses an ECDSA-only signature of an enrolled address anyway (docs/hybrid-pq-accounts.md section 4)
const pqRefuses = pqEnrolledSender;
// before the window opens this waits two seconds at most: with a slow RPC the user saw no window for up to forty. resolve() asks
// again, without this limit, before anything is signed.
const pqRefusesSoon = (account, n) => Promise.race([pqRefuses(account, n), new Promise((r) => setTimeout(r, 2000, false))]);
// the keys of an account of a recovery phrase: the ECDSA key must give the account's own address
function pqKeysOf(account, n, info, { enrol = false, rotate = false } = {}) {
  const src = account.oysPq;
  if (!src) throw new Error(IMPORTED_TEXT);
  stillOpen(account.oysAt);
  const net = PQ_NETWORKS[n.key];
  const ecdsa = ecdsaKey(src.mnemonic, src.index);
  if (addressOf(ecdsa).toLowerCase() !== account.address.toLowerCase()) throw new Error('The keys of this account do not match its address. Nothing was signed.');
  if (enrol) return { ecdsa, key: pqKeys.key(src.mnemonic, n.id, net.genesis, src.index, 1), version: 1, newKey: null };
  const version = pqKeys.versionOf({ mnemonic: src.mnemonic, chainId: n.id, genesis: net.genesis, index: src.index, keyHash: info.keyHash });
  if (!version) throw new Error('The post-quantum key of this address was not made by this wallet from this recovery phrase. Nothing was signed.');
  return { ecdsa, key: pqKeys.key(src.mnemonic, n.id, net.genesis, src.index, version), version, newKey: rotate ? pqKeys.key(src.mnemonic, n.id, net.genesis, src.index, version + 1) : null };
}
// gas of a hybrid transaction: the node's estimate (it adds the ML-DSA-44 charge for an enrolled sender, an enrolment or
// a rotation); a gas given by the caller is for a plain transaction, so the charge of one signature is added to it
async function pqGasFor(n, from, tx, keys, { enrol, rotate }) {
  if (tx.gas) return BigInt(tx.gas) + PQ_USE_GAS;
  const est = BigInt(await reader(n).request({ method: 'eth_estimateGas', params: [{
    from, ...(tx.to ? { to: tx.to } : {}), value: toHex(tx.value || 0n), ...(tx.data && tx.data !== '0x' ? { data: tx.data } : {}),
    ...(enrol ? { pqPublicKey: toHex(keys.key.publicKey) } : {}), ...(rotate ? { pqNewPublicKey: toHex(keys.newKey.publicKey) } : {}),
  }] }));
  return tx.data && tx.data !== '0x' ? est + (est * GAS_MARGIN_PERCENT) / 100n : est;
}
// Signs and sends a type 0x50 transaction: an enrolment, a rotation, or any transaction of an enrolled address. Same
// fee bounds as sendFrom (shown: the fee the screen showed, at: the price of gas when the screen was read).
async function pqSend(account, n, tx, { enrol = false, rotate = false } = {}, shown, at) {
  if (!pqOn(n)) throw new Error('Hybrid signatures are not offered on this network. Nothing was sent.');
  const c = reader(n);
  await pqGenesis(n, c);
  const info = await pqInfoOf(n, account.address, true);
  if (!info || !info.active) throw new Error('Hybrid signatures are not active on this network. Nothing was sent.');
  if (enrol && info.enrolled) throw new Error('This address already uses hybrid signatures.');
  if (enrol && neverEnrol(n, account.address)) throw new Error(NEVER_ENROL_TEXT);
  if (enrol && !info.enrolOpen) throw new Error(CLOSED_TEXT);
  if (!enrol && !info.enrolled) throw new Error('This address does not use hybrid signatures. Nothing was sent.');
  const keys = pqKeysOf(account, n, info, { enrol, rotate });
  const [gas, fees] = await Promise.all([pqGasFor(n, account.address, tx, keys, { enrol, rotate }), feesOf(n)]);
  if (/^\d{1,30}(\.\d{1,18})?$/.test(String(shown ?? ''))) {
    const most = gas * perGas(fees);
    if (feeMoved(most, parseEther(String(shown)))) throw new FeeMoved(`The network fee went up while you were looking: now at most ${formatEther(most)} ${n.symbol}. Nothing was sent. Look at it again.`);
  } else if (/^\d{1,40}$/.test(String(at ?? '')) && BigInt(at) > 0n && priceMoved(perGas(fees), at)) {
    throw new FeeMoved(`The price of gas went up while you were looking: now at most ${formatEther(gas * perGas(fees))} ${n.symbol} for this transaction. Nothing was sent. Look at it again.`);
  }
  const nonce = await c.getTransactionCount({ address: account.address, blockTag: 'pending' });
  const feeCap = fees.maxFeePerGas || fees.gasPrice;
  const tip = fees.maxFeePerGas ? fees.maxPriorityFeePerGas : fees.gasPrice;
  const { raw, hash, from } = signPQTx({ chainId: n.id, nonce, maxPriorityFeePerGas: tip, maxFeePerGas: feeCap, gas, to: tx.to || null, value: tx.value || 0n, data: tx.data || '0x', accessList: [] }, { key: keys.key, enrol, newKey: keys.newKey, ecdsa: keys.ecdsa });
  if (from.toLowerCase() !== account.address.toLowerCase()) throw new Error('The signature is not of this account. Nothing was sent.');
  try { return await handOver(n, c, { raw, hash }, entryOf(account, tx, enrol || rotate)); } finally { pqCache.delete(pqCacheKey(n, account.address)); }
}
// the view of an account, with the service keys of OysBio (core/pq-account.js PQ_NEVER_ENROL) never offered enrolment
function pqViewOf(n, address, info, account) {
  const view = pqView(info, account);
  return view === 'offer' && neverEnrol(n, address) ? 'service' : view;
}
// what the popup shows for the selected account: the view, the texts and the fees (one estimate each)
async function pqScreen(account, accountType, n) {
  if (!pqOn(n)) return { view: 'hidden' };
  // the gate: another genesis than the pinned one shows nothing (pqGate)
  try { await pqGenesis(n, reader(n)); } catch { return { view: 'hidden' }; }
  const info = await pqInfoOf(n, account.address, true);
  const view = pqGateOpen(n, pqGenesisSeen.get(`${n.key}|${n.rpc}`), info) ? pqViewOf(n, account.address, info, { type: accountType }) : 'hidden';
  const out = { view, network: n.key, label: PQ_LABEL, detail: PQ_DETAIL };
  if (view === 'hidden') return { view, network: n.key };
  if (view === 'imported') return { ...out, text: IMPORTED_TEXT };
  if (view === 'closed') return { ...out, text: CLOSED_TEXT };
  if (view === 'service') return { ...out, text: NEVER_ENROL_TEXT };
  const c = reader(n);
  await pqGenesis(n, c);
  const [fees, balance] = await Promise.all([feesOf(n), c.getBalance({ address: account.address })]);
  const price = perGas(fees);
  if (view === 'offer') {
    const keys = pqKeysOf(account, n, info, { enrol: true });
    const gas = await pqGasFor(n, account.address, { to: account.address, value: 0n }, keys, { enrol: true });
    const maxFee = gas * price;
    return { ...out, enrol: enrolText({ network: n, gas, price }), maxFee: formatEther(maxFee), maxFeeWei: maxFee.toString(), balance: balance.toString(), enough: balance >= maxFee };
  }
  // hybrid: the status line, the closed notice when enrolment is closed, and the rotation screen (only for this wallet's key)
  const res = { ...out, status: statusLine(info.sinceBlock ?? 0n), closed: info.enrolOpen ? null : CLOSED_TEXT };
  if (!account.oysPq) return { ...res, rotateProblem: IMPORTED_TEXT };
  try {
    const keys = pqKeysOf(account, n, info, { rotate: true });
    const gas = await pqGasFor(n, account.address, { to: account.address, value: 0n }, keys, { rotate: true });
    const maxFee = gas * price;
    return { ...res, rotate: rotateText({ network: n, version: keys.version + 1, gas, price }), maxFee: formatEther(maxFee), balance: balance.toString(), enough: balance >= maxFee };
  } catch (e) {
    return { ...res, rotateProblem: e.message };
  }
}

// before the approval is mined, the bridge transfer itself cannot be estimated; its cap is then this many gas
const BRIDGE_GAS_CEILING = 1000000n;

async function feeQuote(n, tx, from) {
  const c = reader(n);
  const [gas, fees, balance] = await Promise.all([
    gasFor(n, from, tx),
    feesOf(n),
    c.getBalance({ address: from }),
  ]);
  const maxFee = gas * (fees.maxFeePerGas || fees.gasPrice || 0n);
  return { gas: gas.toString(), maxFee: formatEther(maxFee), balance: formatEther(balance), enough: balance >= maxFee + (tx.value || 0n) };
}

// The address of the private vault belongs to the Testnet's own rules; nobody has a key for it. Coins sent there on any
// other network, and tokens or NFTs sent there on any network, are lost for good. On the Testnet less than the smallest
// deposit (LIMITS.minDeposit, 1 tOYS) is credited to nobody: the validators' service does not count it, and nobody can
// take it out again. value: the coins that would go there (wei), when it is known.
// The vault of the Mainnet is a contract. It takes the coin of the network from anybody and refuses too little by itself; what is sent to that
// address on another network, or as a token, stays there for good.
function vaultProblem(n, to, coinOnly, value, token) {
  if (isMainnetVault(to)) {
    if (n.key !== 'mainnet') return `That is the address of the private vault, which exists on OysBio Chain only. On ${n.name} nobody can use it: what is sent there is lost. Nothing was sent.`;
    return token ? 'The private vault holds only the coin of the network. Tokens and NFTs sent there are lost. Nothing was sent.' : '';
  }
  if (!isVault(to)) return '';
  if (n.key !== 'testnet') return `That is the address of the private vault of the OysBio Testnet. On ${n.name} nobody can use it: what is sent there is lost. Nothing was sent.`;
  if (!coinOnly) return 'The private vault holds only the coin of the network. Tokens, NFTs and contract calls sent there are lost. Nothing was sent.';
  if (value !== undefined && BigInt(value) < PRIVATE_LIMITS.minDeposit) return `Less than ${formatAmount(PRIVATE_LIMITS.minDeposit)} ${n.symbol} sent to the private vault is credited to nobody and is lost. Nothing was sent.`;
  return '';
}
async function buildSend(n, from, { to, amount, token, nft, tokenId, kind, pay }) {
  if (!isAddress(String(to || ''))) throw new Error('Enter a valid 0x address.');
  // Pay → oysbio.com (next release): OysBioPay.pay(ref, product) at the address pinned in core/pay.js for this network, and only
  // there; the coin of the network only. The fee, nonce, signature (hybrid accounts too) are the ones of every send.
  if (pay !== undefined) {
    if (token || nft || !pay || typeof pay !== 'object') throw new Error('An oysbio.com payment is made in the coin of the network. Nothing was sent.');
    return payTxOf(n.id, { to, amount, ref: pay.ref, product: pay.product });
  }
  const coin = !token && !nft;
  const typed = String(amount ?? '').trim();
  const lost = vaultProblem(n, to, coin, coin && /^\d+(\.\d+)?$/.test(typed) ? parseEther(typed) : undefined, !coin);
  if (lost) throw new Error(lost);
  // the page adds coins only for an address that has a private address; sent from here they could end up waiting in public under the sender
  if (isMainnetVault(to)) throw new Error('That is the private vault. Add coins to a private balance under Private instead. Nothing was sent.');
  // your own quantum vault exists on one OysBio network only: sent to its address anywhere else, coins are lost
  const home = await ownVaultElsewhere(n, to);
  if (home) throw new Error(`That is your quantum vault on ${home.name}. It exists on ${home.name} only: what is sent to that address on ${n.name} is lost for good. Switch to ${home.name} first. Nothing was sent.`);
  if (nft) {
    if (!isAddress(String(nft)) || !/^\d+$/.test(String(tokenId))) throw new Error('Unknown NFT.');
    if (kind === 'ERC-1155') {
      const count = String(amount ?? '').trim();
      if (!/^\d{1,30}$/.test(count) || BigInt(count) <= 0n) throw new Error('Enter how many to send: a whole number above zero.');
      const held = await reader(n).readContract({ address: getAddress(nft), abi: erc1155Abi, functionName: 'balanceOf', args: [getAddress(from), BigInt(tokenId)] });
      if (BigInt(count) > held) throw new Error(`You hold ${held} of this item.`);
      return erc1155Transfer(nft, from, to, tokenId, count);
    }
    return nftTransfer(nft, from, to, tokenId);
  }
  if (!/^\d+(\.\d+)?$/.test(String(amount || '').trim())) throw new Error('Enter the amount as a number, for example 1.5');
  if (token) {
    const t = await tokenInfo(n, token);
    const units = parseUnits(String(amount).trim(), t.decimals);
    if (units <= 0n) throw new Error('Enter an amount above zero.');
    return erc20Transfer(t.address, to, units);
  }
  const value = parseEther(String(amount).trim());
  if (value <= 0n) throw new Error('Enter an amount above zero.');
  return { to: getAddress(to), value };
}

// what the wallet reads of a site's transaction, and nothing else, is kept while it waits; dappTx has checked these already
const keptTx = (t) => Object.fromEntries([['from', t.from], ['to', t.to], ['data', t.data || t.input], ['value', t.value], ['gas', t.gas ?? t.gasLimit]]
  .filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.slice(0, k === 'data' ? MAX_CALL_DATA + 2 : 80)]));
function dappTx(t, from, n) {
  if (!t || typeof t !== 'object') throw new Error('Missing transaction.');
  if (t.from && String(t.from).toLowerCase() !== from.toLowerCase()) throw new Error('The transaction is from an account that is not selected in OysBio Wallet.');
  if (t.to != null && !isAddress(t.to)) throw new Error('Invalid recipient address.');
  // data and input are two names of one field: a request that fills both differently is refused, so the words and what is sent
  // can never come from different ones
  if (t.data != null && t.input != null && String(t.data).toLowerCase() !== String(t.input).toLowerCase()) throw new Error('The transaction gives two different data fields (data and input).');
  const data = t.data || t.input;
  if (data != null && !isHex(data)) throw new Error('Invalid transaction data.');
  // whole bytes only: half a byte would be filled up when it is signed, and the call signed would not be the one shown
  if (data != null && !wholeBytes(data)) throw new Error('Invalid transaction data: an odd number of hex digits.');
  const big = (v, name) => {
    if (v == null) return undefined;
    if (!isHex(v) || v.length > 66) throw new Error(`Invalid ${name}.`); // a word of the chain is 32 bytes
    return hexToBigInt(v);
  };
  // data in small letters: the same bytes, and the wallet then knows a call written in capitals too
  const tx = { to: t.to ? getAddress(t.to) : undefined, data: data ? data.toLowerCase() : undefined, value: big(t.value, 'value') || 0n };
  const lost = n ? vaultProblem(n, tx.to, !data || data === '0x', tx.value) : '';
  if (lost) throw new Error(lost);
  const gas = big(t.gas ?? t.gasLimit, 'gas');
  if (gas) tx.gas = gas;
  return tx;
}

// The quantum vault (both OysBio networks, a trial on Mainnet; core/quantum.js)
// The vault's secret (its master) is made from the recovery phrase here, kept in memory while the wallet is unlocked and never
// stored or sent anywhere. What is stored is the journal: per vault, the message each one-time key has signed (no secret) and the
// highest key used, so that a key never signs two different transfers. The journal survives "Erase this wallet". One storage
// entry per vault (QJ_PREFIX + chain id + address), written only inside quantumLocked; older wallets kept all vaults in one map
// under QJ_LEGACY.
const quantumCache = new Map();
const QJ_LEGACY = 'quantumJournal';
const QJ_PREFIX = 'qj:';
// gas the transfer inside the vault must at least get: a coin transfer, a token transfer (or other call); more when
// the call's own estimate asks for it (1.5 times), at most Q_MAX_MIN_GAS (a signed call that no block can hold would
// leave its key unusable)
const Q_MIN_GAS_COIN = 30000n;
const Q_MIN_GAS_CALL = 100000n;
const Q_MAX_MIN_GAS = 3000000n;
// the most a vault transfer costs in gas, for the fee shown before signing (about 225,000 is used): this, or the
// signature check plus the call's minimum gas when that is more
const Q_GAS_SHOWN = 400000n;
const qGasShown = (minGas) => {
  const g = 300000n + (BigInt(minGas) * 64n) / 63n + 50000n;
  return g > Q_GAS_SHOWN ? g : Q_GAS_SHOWN;
};
// the genesis block each vault network's RPC has reported, checked against the pin once per worker
const quantumGenesisSeen = new Map();
// RPCs where the dry run could not run (no state overrides: 'unsupported'; overrides ignored: 'ignored')
const quantumDryRunSkipped = new Map();
// one vault operation at a time: two transfers signed at once could otherwise both take the same key
let quantumQueue = Promise.resolve();
const quantumLocked = (fn) => {
  const run = quantumQueue.then(fn, fn);
  quantumQueue = run.catch(() => {});
  return run;
};

// the recovery phrase the vault is made from: the wallet of the selected account, else the first wallet
function quantumWalletOf(vault, index) {
  const ws = walletsOf(vault);
  if (!ws.length) return null;
  const a = vault.accounts[index];
  const id = a && a.type === 'hd' ? a.phrase || 0 : ws[0].id;
  const w = ws.find((x) => x.id === id) || ws[0];
  const mnemonic = w.id === 0 ? vault.mnemonic : (vault.phrases || []).find((p) => p.id === w.id).mnemonic;
  return { id: w.id, name: w.name, mnemonic, at: vault.oysAt };
}
// the vault of one derivation (core/quantum.js DERIVATIONS; the newest by default)
function quantumVault({ mnemonic, at }, n, d = quantumDerivations(n)[0]) {
  stillOpen(at);
  const k = `${n.id}|${d.id}|${mnemonic}`;
  if (!quantumCache.has(k)) {
    if (quantumCache.size > 16) quantumCache.clear();
    quantumCache.set(k, { ...vaultOf(mnemonic, n.id, QUANTUM_NETWORKS[n.key].genesis, 0, d), keys: new Map() });
  }
  return quantumCache.get(k);
}
// every derivation a release has used on this network and genesis, newest first
function quantumDerivations(n) {
  const ds = derivationsFor(n.key, QUANTUM_NETWORKS[n.key].genesis);
  if (!ds.length) throw new Error(`The quantum vault of this wallet does not know ${n.name} yet. Nothing was signed.`);
  return ds;
}
// all vaults of a phrase on a network, newest derivation first, with whether each one exists on chain. A vault made by
// an earlier release (another creation code or tag) is still found here, so no update can hide it.
async function quantumVaults(c, w, n) {
  const vs = quantumDerivations(n).map((d) => quantumVault(w, n, d));
  const codes = await Promise.all(vs.map((v) => c.getCode({ address: v.address })));
  return vs.map((v, i) => ({ v, deployed: !!codes[i] && codes[i] !== '0x' }));
}
// the vault the user works with: the one the review named (`want`), else the newest one that exists, else the newest
function quantumPick(list, want) {
  if (want !== undefined) return list.find((x) => same(x.v.address, want)) || null;
  return list.find((x) => x.deployed) || list[0];
}
// One wallet: the vault's OYS balance beside the account's, on the same network only. 'none' when the network has no vault or
// this phrase has not created one; 'unavailable' when it cannot be read now (never counted). owner: the selected account. After
// its enrolment (hybrid signatures), an empty vault is not shown for it any more (state 'none', pqEmpty): its coins are in the
// account. A vault that still holds coins is shown as before.
async function quantumBalanceOf(n, s, index, wait = ALL_WAIT, owner) {
  const none = { state: 'none', chainId: n.id };
  if (!QUANTUM_NETWORKS[n.key] || !s.vault) return none;
  const w = quantumWalletOf(s.vault, index);
  if (!w) return none;
  let timer;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('late')), wait); });
  try {
    return await Promise.race([late, (async () => {
      const c = reader(n);
      await quantumGenesis(n, c);
      const picked = quantumPick(await quantumVaults(c, w, n));
      if (!picked || !picked.deployed) return none;
      const balance = await c.getBalance({ address: picked.v.address });
      if (owner && balance === 0n && (await pqHybridHere(n, owner))) return { ...none, pqEmpty: true };
      return { state: 'ok', chainId: n.id, balance: balance.toString(), address: picked.v.address, trial: !n.testnet };
    })()]);
  } catch {
    return { state: 'unavailable', chainId: n.id };
  } finally { clearTimeout(timer); }
}

// The plan of one OYS payment from the account and its vault (core/combined.js planSend). The vault part goes through
// the vault's own review (quantumQuote: the journal, the lookup of a key's public signature, refusing what it cannot
// read), so every rule of the vault holds for it. Nothing here moves coins into the vault.
async function totalPlan(args) {
  const { s, l, account, address, index } = await current();
  if (!account) throw new Error('Unlock the wallet first.');
  sameAccount(args && args.from, address);
  const n = reviewedNet(l, args, true);
  if (!QUANTUM_NETWORKS[n.key]) throw new Error(`The combined balance is on OysBio Chain only. Nothing was sent.`);
  if (args.token) throw new Error('Only OYS is sent from the combined balance.');
  const mode = ['auto', 'account', 'vault'].includes(args.mode) ? args.mode : 'auto';
  const tx = await buildSend(n, address, { to: args.to, amount: args.amount });
  const c = reader(n);
  const [balance, fees, vault] = await Promise.all([c.getBalance({ address }), feesOf(n), quantumBalanceOf(n, s, index, 15000)]);
  // the account's part is at most its balance: the gas is estimated for what it can send, not for the whole amount
  const gas = await gasFor(n, address, { to: tx.to, value: tx.value <= balance ? tx.value : 0n });
  if (vault.address && tx.to.toLowerCase() === vault.address.toLowerCase()) throw new Error('This is your quantum vault: add to it with a plain Send from the account. Nothing was sent.');
  const price = fees.maxFeePerGas || fees.gasPrice || 0n;
  const accFee = gas * price;
  let vaultFee = (qGasShown(Q_MIN_GAS_COIN) + (await pqExtraFor(n, address))) * price;
  const plan = () => planSend({ chainId: n.id, amount: tx.value, mode, symbol: n.symbol, account: { balance, fee: accFee }, vault: { ...vault, fee: vaultFee } });
  let p = plan();
  if (p.error) throw new Error(p.error);
  let vq = null;
  for (let round = 0; round < 2 && BigInt(p.fromVault) > 0n; round++) {
    vq = await uiActions.quantumQuote({ network: n.key, to: tx.to, amount: formatEther(BigInt(p.fromVault)), vault: vault.address });
    const real = parseEther(vq.maxFee);
    if (real <= vaultFee) break;
    // the vault's call needs more gas than a plain coin transfer: the account keeps that much more
    vaultFee = real;
    p = plan();
    if (p.error) throw new Error(p.error);
    vq = null;
  }
  if (BigInt(p.fromVault) > 0n && !vq) throw new Error('The vault part could not be priced. Nothing was sent.');
  return { n, address, to: tx.to, amount: tx.value, p, vq, vault, accFee };
}
// the user's own vault addresses on every vault network, made once per set of recovery phrases and kept in memory. Map: address
// (small letters) → the network it lives on.
let ownVaults = { key: '', map: null };
function ownVaultMap(vault) {
  const phrases = [];
  for (const w of walletsOf(vault)) {
    const mnemonic = w.id === 0 ? vault.mnemonic : ((vault.phrases || []).find((p) => p.id === w.id) || {}).mnemonic;
    if (mnemonic) phrases.push(mnemonic);
  }
  const key = keccak256(stringToHex(phrases.join('\n')));
  if (ownVaults.key !== key) {
    const map = new Map();
    for (const mnemonic of phrases) {
      for (const k of Object.keys(QUANTUM_NETWORKS)) {
        const net = NETWORKS[k];
        if (!net) continue;
        for (const d of derivationsFor(k, QUANTUM_NETWORKS[k].genesis)) map.set(vaultOf(mnemonic, net.id, QUANTUM_NETWORKS[k].genesis, 0, d).address.toLowerCase(), net);
      }
    }
    ownVaults = { key, map };
  }
  return ownVaults.map;
}
// your own quantum vault exists on one OysBio network only: the network whose address `to` is, when that is another chain than
// `n` (compared by chain id: a custom entry for the same chain is the same network). Errors are not hidden: a send that cannot be
// checked is not sent.
async function ownVaultElsewhere(n, to) {
  if (!isAddress(String(to || ''))) return null;
  const { s } = await current();
  if (!s || !s.vault) return null;
  const home = ownVaultMap(s.vault).get(String(to).toLowerCase());
  return home && home.id !== n.id ? home : null;
}
// the same for a site's transaction: its recipient, and the recipient of an ERC-20 transfer or transferFrom in it
async function ownVaultInTx(n, tx) {
  const to = [tx.to];
  const sel = String(tx.data || '').slice(0, 10).toLowerCase();
  if (sel === '0xa9059cbb' || sel === '0x23b872dd') {
    try {
      const { functionName, args } = decodeFunctionData({ abi: erc20Abi, data: tx.data });
      to.push(functionName === 'transfer' ? args[0] : args[1]);
    } catch { /* not a token transfer after all */ }
  }
  // the receiver of a swap on a Uniswap V2 style router (OysBio DEX and most others)
  const swapTo = swapRecipient(tx.data);
  if (swapTo) to.push(swapTo);
  for (const a of to) {
    const home = await ownVaultElsewhere(n, a);
    if (home) throw new Error(`That goes to your quantum vault on ${home.name}. It exists on ${home.name} only: what is sent to that address on ${n.name} is lost for good. Nothing was sent.`);
  }
}
// a bridge whose receiver is the user's own quantum vault must arrive on the vault's own network (compared by chain id; a
// destination that is not an EVM chain has no such address anyway)
async function ownVaultBridgeProblem(recipient, dest) {
  const home = await ownVaultElsewhere({ id: dest && dest.chainId != null ? Number(dest.chainId) : -1 }, recipient);
  return home ? `That is your quantum vault on ${home.name}. It exists on ${home.name} only: what is bridged to that address on ${(dest && dest.chain) || 'another chain'} is lost for good. Nothing was sent.` : '';
}
const quantumKey = (v, i) => {
  if (!v.keys.has(i)) v.keys.set(i, keyHash(v.salt, v.master, i));
  return v.keys.get(i);
};
// The network must still be the one whose genesis the wallet knows: after a restart from a new genesis (same chain
// id), the vault and its keys of the old chain must not be used, and the wallet derives new ones only once it knows the
// new genesis (core/quantum.js mixes it into the master).
async function quantumGenesis(n, c) {
  const pin = QUANTUM_NETWORKS[n.key].genesis.toLowerCase();
  // per network AND per RPC address: another RPC for the same network is checked again
  const seen = `${n.key}|${n.rpc}`;
  if (quantumGenesisSeen.get(seen) !== pin) {
    const b = await c.getBlock({ blockNumber: 0n });
    const got = String(b && b.hash).toLowerCase();
    if (got !== pin) throw new Error(`${n.name} reports another genesis block than this wallet knows (${got.slice(0, 10)}…): the network may have been restarted. The quantum vault waits for a wallet update. Nothing was signed.`);
    quantumGenesisSeen.set(seen, pin);
  }
}
const qjKey = (chainId, vault) => `${QJ_PREFIX}${chainId}:${String(vault).toLowerCase()}`;
// the journal of one vault; the 0.7.3 map is read too (a vault made by 0.7.3 has another address, so this only
// matters for a journal written by a test build)
async function quantumJournal(jkey) {
  const got = await L.get([jkey, QJ_LEGACY]);
  if (got[jkey]) return journalOf(got[jkey]);
  const legacy = (got[QJ_LEGACY] || {})[jkey.slice(QJ_PREFIX.length)];
  return journalOf(legacy || null);
}
// writes one vault's journal: call only inside quantumLocked, so that no two writers interleave
async function quantumJournalSave(jkey, j) {
  await L.set({ [jkey]: journalOf(j) });
}
const QUANTUM_ONLY = 'The quantum vault runs on OysBio Chain only. Switch to OysBio Chain.';
const QUANTUM_PHRASE = 'The quantum vault is made from a recovery phrase. Add or import one under Accounts first.';

// the vault of the selected wallet on the reviewed network, with its key state read from the chain
async function quantumContext(args, required) {
  const { s, l, account, address, index } = await current();
  if (!account) throw new Error('Unlock the wallet first.');
  const n = reviewedNet(l, args, required);
  if (!QUANTUM_NETWORKS[n.key]) throw new Error(QUANTUM_ONLY);
  const w = quantumWalletOf(s.vault, index);
  if (!w) throw new Error(QUANTUM_PHRASE);
  const c = reader(n);
  await quantumGenesis(n, c);
  // the vault the review named, among every derivation of these words; else the newest that exists
  const picked = quantumPick(await quantumVaults(c, w, n), args && args.vault !== undefined ? args.vault : undefined);
  // a transfer reviewed for one vault is never signed by another (the selected account changed meanwhile)
  if (!picked) throw new Error('The selected account changed while you were reviewing: this is another vault. Nothing was signed. Review again.');
  const v = picked.v;
  if (!picked.deployed) throw new Error('Create the vault first.');
  const read = (functionName) => c.readContract({ address: v.address, abi: VAULT_ABI, functionName });
  const [nonceBig, onKey] = await Promise.all([read('nonce'), read('keyHash')]);
  const nonce = Number(nonceBig);
  return { n, l, w, v, c, account, address, nonce, onKey, keyOk: same(onKey, quantumKey(v, nonce)), jkey: qjKey(n.id, v.address) };
}

// A signature of the current key that is already public: sent from another browser or device, or before a reinstall,
// which this browser's journal cannot know. A transaction to the vault that carries one (still pending, or mined and
// reverted) holds the only message this key may ever sign. core/quantum.js findPublished: the pending
// block, EVERY execute() call to the vault on the explorer since this key became current
// (found from the vault's Executed events on chain), and the blocks the explorer has not indexed yet. When the explorer cannot be
// used (unreachable, behind, too many calls, or a network without one), the same window is read from the network itself, block by
// block, paced, and resumed where the last check stopped (the mark under
// qsKey). If any part cannot be read, nothing is signed. A vault is only signed for once it exists (quantumContext),
// so key #0's window starts at the block where the vault was created (CreateX ContractCreation).
const qsKey = (chainId, vault) => `qscan:${chainId}:${String(vault).toLowerCase()}`;
async function quantumPublished(ctx) {
  const { n, v, c, nonce, onKey } = ctx;
  // blocks are read LOOKUP_RPC_BATCH at a time in one batch request (the public RPC counts each block as one request)
  const cb = createPublicClient({ chain: chainOf(n), transport: http(n.rpc, { batch: { batchSize: LOOKUP_RPC_BATCH, wait: 0 } }) });
  const skey = qsKey(n.id, v.address);
  const io = {
    pending: async () => ((await c.getBlock({ blockTag: 'pending', includeTransactions: true })) || {}).transactions || [],
    executed: async () => (await c.getContractEvents({ address: v.address, abi: VAULT_ABI, eventName: 'Executed', fromBlock: 0n, toBlock: 'latest' }))
      .map((e) => ({ nonce: e.args.nonce, blockNumber: e.blockNumber })),
    head: () => c.getBlockNumber(),
    tx: (hash) => c.getTransaction({ hash }),
    // a block that is missing or comes without its transactions is an error, never an empty block
    block: async (b) => {
      const got = await cb.getBlock({ blockNumber: BigInt(b), includeTransactions: true });
      if (!got || !Array.isArray(got.transactions)) throw new Error(`Block ${b} came without its transactions.`);
      return got.transactions;
    },
    // the check through the network
    executedIn: async (from, to) => (await c.getContractEvents({ address: v.address, abi: VAULT_ABI, eventName: 'Executed', fromBlock: BigInt(from), toBlock: BigInt(to) }))
      .map((e) => ({ nonce: e.args.nonce, blockNumber: e.blockNumber })),
    createdIn: async (from, to) => (await c.getContractEvents({ address: CREATEX, abi: CREATEX_ABI, eventName: 'ContractCreation', args: { newContract: v.address }, fromBlock: BigInt(from), toBlock: BigInt(to) }))
      .map((e) => ({ blockNumber: e.blockNumber })),
    // what an earlier check read (a shortcut only: "Erase this wallet" removes it, the journals stay)
    mark: async () => (await L.get(skey))[skey] || null,
    saveMark: (m) => (m ? L.set({ [skey]: m }) : L.remove(skey)),
  };
  if (n.explorer) {
    // the vault's execute() calls only; 404 on an explorer that does not have the list yet
    io.calls = async (from, before) => {
      const q = `from=${Number(from)}${before ? `&before=${encodeURIComponent(before)}` : ''}`;
      const r = await fetch(`${n.explorer}/api/vault-calls/${v.address}?${q}`, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw Object.assign(new Error(String(r.status)), { status: r.status });
      return r.json();
    };
    io.page = async (p) => {
      const r = await fetch(`${n.explorer}/api/address/${v.address}?tab=txs&page=${p}`, { credentials: 'omit', signal: AbortSignal.timeout(10000) });
      if (!r.ok) throw new Error(String(r.status));
      return r.json();
    };
  }
  return findPublished(io, { chainId: n.id, vault: v.address, salt: v.salt, index: nonce, keyHash: onKey });
}

// Before a key signs for the first time: an earlier public signature of it is recorded in the journal (it becomes the
// transfer waiting under "Send it now"). Returns the journal. Call inside quantumLocked.
async function quantumAdopt(ctx, j) {
  if (!ctx.keyOk || j.e[String(ctx.nonce)] || ctx.nonce <= j.max) return j;
  const found = await quantumPublished(ctx);
  if (!found) return j;
  const { nextKeyHash, ...entry } = found;
  const k = journalAdd(j, ctx.nonce, { ...entry, at: Date.now(), found: true, nextKeyHash });
  await quantumJournalSave(ctx.jkey, k);
  return k;
}

// a transaction that the network still holds without a block: a resend would only revert beside it
async function quantumStillWaiting(c, hash) {
  if (!hash) return false;
  if (await c.getTransactionReceipt({ hash }).catch(() => null)) return false;
  return !!(await c.getTransaction({ hash }).catch(() => null));
}

// a transfer of the coin or of a token from the vault, checked before anything is signed: the vault must hold it and
// the call must go through when made from the vault (an eth_call from its address: no signature is involved)
async function quantumCall(ctx, args) {
  const { n, v, c } = ctx;
  // the validators' service counts only transactions that go to the private vault themselves; coins that a contract
  // passes on to it (the quantum vault is one) belong to nobody there
  if (isVault(args.to)) throw new Error('Coins that the quantum vault sends to the private vault are credited to nobody and are lost: only a transaction from your own account counts. Nothing was signed.');
  const tx = await buildSend(n, v.address, { to: args.to, amount: args.amount, token: args.token || undefined });
  const value = tx.value || 0n;
  const data = tx.data || '0x';
  if (data === '0x') {
    const held = await c.getBalance({ address: v.address });
    if (held < value) throw new Error(`The vault holds ${formatEther(held)} ${n.symbol}. Nothing was signed.`);
  }
  const call = { account: v.address, to: tx.to, value, data: data === '0x' ? undefined : data };
  let answer;
  try {
    answer = (await c.call(call)).data;
  } catch (e) {
    throw new Error(`The vault cannot make this transfer: ${(e.shortMessage || e.message || 'the call fails').slice(0, 160)}. Nothing was signed.`);
  }
  // a token that answers false without a revert would use up a key and move nothing
  if (tokenSaidNo(data, answer)) throw new Error('The token refuses this transfer from the vault (it answers false). Nothing was signed.');
  // the gas the call needs, from its own estimate (which also counts the 21,000 of a transaction: a margin)
  let minGas = data === '0x' ? Q_MIN_GAS_COIN : Q_MIN_GAS_CALL;
  const est = await c.estimateGas(call).catch(() => 0n);
  if ((est * 3n) / 2n > minGas) minGas = (est * 3n) / 2n;
  if (minGas > Q_MAX_MIN_GAS) throw new Error(`This transfer needs more gas (${est}) than the vault signs for. Nothing was signed.`);
  return { to: getAddress(tx.to), value, data, minGas };
}
const sameCall = (e, call) => e && same(e.to, call.to) && String(e.value) === call.value.toString() && String(e.data).toLowerCase() === call.data.toLowerCase() && String(e.minGas) === call.minGas.toString();
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();

// Signs the call with the vault's current key and sends it. Order: a dry run with a throw-away key (core/quantum.js dryRun: the
// real signature never goes into an eth_call), the journal records the message, the signature is made and checked against the key
// on chain here, then it is sent with a fixed gas limit (no eth_estimateGas with the real signature either): the only way the
// real signature leaves this browser is the broadcast transaction. Any account may send it; the selected account pays the network
// fee. Call inside quantumLocked.
async function quantumSign(ctx, call, resend, shown) {
  const { n, v, c, nonce, account, jkey } = ctx;
  if (!ctx.keyOk) throw new Error(`The vault's current key is not key #${nonce} of these words. Nothing was signed.`);
  // no new signature over calldata above 32 KB (a transfer already signed is only sent again, unchanged)
  if (!resend) callDataCheck(call.data);
  const next = quantumKey(v, nonce + 1);
  const m = messageHash({ chainId: n.id, vault: v.address, nonce, to: call.to, value: call.value, data: call.data, minGas: call.minGas, nextKeyHash: next });
  // keys the chain has retired (the vault's key is ours at this nonce) keep only their last few records
  let j = journalPrune(await quantumJournal(jkey), nonce);
  j = await quantumAdopt(ctx, j);
  const fresh = journalCheck(j, nonce, m) === 'new';
  if (fresh && !resend) {
    // the whole execute, with a key that is not the vault's: does the transfer go through inside the vault?
    const dry = dryRun({ chainId: n.id, vault: v.address, salt: v.salt, nonce, ...call }, toHex(crypto.getRandomValues(new Uint8Array(32))));
    let ok = null;
    try {
      ({ result: ok } = await c.simulateContract({ account, address: v.address, abi: VAULT_ABI, functionName: 'execute', args: dry.args, stateOverride: dry.stateOverride }));
    } catch (e) {
      // a revert is told apart from an RPC without state overrides: then the check of the call from the vault (quantumCall)
      // stands alone, and the RPC is remembered
      const verdict = dryRunVerdict(e);
      if (verdict.refuse) throw new Error(verdict.refuse);
      quantumDryRunSkipped.set(n.rpc, verdict.why);
    }
    if (ok === false) throw new Error('The transfer would fail inside the vault. Nothing was signed.');
    if (ok === true) quantumDryRunSkipped.delete(n.rpc);
  }
  if (fresh) {
    j = journalAdd(j, nonce, { m, to: call.to, value: call.value.toString(), data: call.data, minGas: call.minGas.toString(), at: Date.now() });
    await quantumJournalSave(jkey, j);
  } else {
    await quantumJournalSave(jkey, j);
    const e = j.e[String(nonce)];
    if (await quantumStillWaiting(c, e.hash)) throw new Error(`Key #${nonce}'s transfer is still waiting in the network (transaction ${String(e.hash).slice(0, 10)}…). Nothing was sent again: wait a minute and open the vault.`);
  }
  const sig = sign(v.salt, v.master, nonce, m);
  if (!same(proves(v.salt, m, sig), ctx.onKey)) throw new Error('The signature does not match the vault key. Nothing was sent.');
  const args = [call.to, call.value, call.data, call.minGas, next, sig];
  // gas fixed to the shown bound: sendFrom estimates nothing, so the signature is not in an eth_estimateGas
  const sent = {};
  const hash = await sendFrom(account, n, { to: v.address, data: encodeFunctionData({ abi: VAULT_ABI, functionName: 'execute', args }), gas: qGasShown(call.minGas) }, shown).catch(orUnsure(sent));
  // the journal keeps the hash also when the answer was lost: "Send it now" then sees a transfer that still waits
  j = await quantumJournal(jkey);
  if (j.e[String(nonce)]) await quantumJournalSave(jkey, journalAdd(j, nonce, { ...j.e[String(nonce)], hash }));
  if (sent.unsure) throw sent.unsure;
  const r = await c.waitForTransactionReceipt({ hash, timeout: 120000 });
  const ev = parseEventLogs({ abi: VAULT_ABI, logs: r.logs, eventName: 'Executed' }).find((x) => same(x.address, v.address));
  if (r.status !== 'success' || !ev) throw new Error(`The vault did not run the transfer (transaction ${hash.slice(0, 10)}…). It stays signed as the next transfer: open the vault and choose "Send it now".`);
  return { hash, key: nonce, success: !!ev.args.success, to: call.to, value: call.value.toString(), data: call.data, dryRun: quantumDryRunSkipped.get(n.rpc) || 'ran' };
}

// a signed transfer that has not run yet, in words: the coin, a token transfer, or another call
async function quantumDescribe(n, e) {
  const out = { to: e.to, value: e.value, call: e.data !== '0x', at: e.at, hash: e.hash || null, found: !!e.found };
  if (e.data && e.data.slice(0, 10).toLowerCase() === '0xa9059cbb') {
    try {
      const { args } = decodeFunctionData({ abi: erc20Abi, data: e.data });
      const t = await tokenInfo(n, e.to).catch(() => null);
      return { ...out, token: { address: e.to, symbol: t ? t.symbol : 'tokens', decimals: t ? t.decimals : 18, to: args[0], amount: args[1].toString() } };
    } catch { /* another call */ }
  }
  return out;
}

// Private transactions (Testnet only; core/private-tx.js and core/private-guard.js)
// A private transfer is an order this wallet signs and the validators' service takes in: it never becomes a transaction.
// The history key is made here from the account, and lives with the opened history in memory only, until the wallet locks. What
// has to survive a sleeping service worker (an order that is not confirmed yet) is kept in session storage, encrypted with the
// key of the wallet's own vault: unreadable while the wallet is locked, gone when the browser closes.
const priv = privateClient({ url: NETWORKS.testnet.rpc, network: PRIVATE_NET });
// Is version 2 open? Then nothing of version 1 is signed here any more. What is remembered is that one yes, nothing of the user.
const privateEnded = switchWatch({ explorer: NETWORKS.testnet.explorer, keep: { get: async () => (await L.get('privateV2')).privateV2, set: (yes) => (yes ? L.set({ privateV2: true }) : L.remove('privateV2')) } });
const PRIVATE_ONLY = 'The private transactions of this wallet run on the Testnet. Switch to the OysBio Testnet to use them.';
const PRIVATE_KEYLESS = 'This account has no key in this wallet: it can be watched, but it cannot sign a private transaction or open a private history.';
const PRIVATE_STORE = 'privateWaiting';
let privateQueue = Promise.resolve();
const privateLocked = (fn) => {
  const run = privateQueue.then(fn, fn);
  privateQueue = run.catch(() => {});
  return run;
};
// per account: { number: its history key, waiting: { order, signature, at, state }, said: { nonce } }
async function privateNotes() {
  const s = await session();
  const sealed = (await S.get(PRIVATE_STORE))[PRIVATE_STORE];
  if (!sealed || !s.keyRaw) return {};
  return openWithKey(s.keyRaw, sealed).catch(() => ({}));
}
async function privateNote(address, change) {
  const s = await session();
  if (!s.keyRaw) return false; // locked meanwhile: what was sealed before stays as it is
  const all = await privateNotes();
  const a = address.toLowerCase();
  all[a] = { ...(all[a] || {}), ...change };
  for (const k of Object.keys(all[a])) if (all[a][k] == null) delete all[a][k];
  await S.set({ [PRIVATE_STORE]: await sealWithKey(s.keyRaw, all) });
  return true;
}
// the account and the network of a private action; signing ones must name both, as the screen showed them
async function privateContext(args, signing) {
  if (signing && (await privateEnded())) throw new Error(PRIVATE_ENDED);
  const [l0, s0] = await Promise.all([local(), session()]);
  const a = s0.vault && s0.vault.accounts[Math.min(l0.selected, s0.vault.accounts.length - 1)];
  if (a && !['hd', 'key'].includes(a.type)) throw new Error(PRIVATE_KEYLESS);
  const { l, account, address } = await current();
  if (!account) throw new Error('Unlock the wallet first.');
  const n = reviewedNet(l, args, signing);
  if (n.key !== 'testnet') throw new Error(PRIVATE_ONLY);
  if (signing && !(args && args.from)) throw new Error('Review again: this screen did not say which account it was for. Nothing was signed.');
  if (args && args.from && !same(args.from, address)) throw new Error('The selected account changed while you were reviewing. Nothing was signed. Review again.');
  return { n, account, address };
}
// what was read is handed out only if the wallet is still open, and still on the same account
async function privateStillOpen(address) {
  const c = await current();
  if (!same(c.address, address)) throw new Error('Unlock the wallet first.');
}
const PRIVATE_STATE = {
  paused: 'Private transactions are paused at the moment. Your private balance stays where it is; nothing was signed.',
  waiting: 'Not enough validators answer at the moment, so nothing can be confirmed. Nothing was signed. Try again in a few minutes.',
  stopped: 'The validators have stopped and an operator has to look. Your private balance is kept; nothing was signed.',
};
// checks what is to be signed against the balance and the limits; returns the order, not signed yet
async function privateOrder({ account, address }, args) {
  const withdraw = args.kind === 'withdraw';
  const note = (await privateNotes())[address.toLowerCase()] || {};
  if (note.waiting && note.waiting.order.deadline + 60 > priv.time()) throw new Error('An earlier private order is not confirmed yet. Open the Private screen and press "Check again" before you sign another one.');
  let plan;
  if (withdraw) {
    const to = String(args.to || '').trim();
    const amount = String(args.amount || '');
    const problem = recipientProblem(to) || amountProblem(/^\d{1,27}$/.test(amount) ? BigInt(amount) : null);
    if (problem) throw new Error(problem);
    plan = { kind: 'withdraw', to, amount };
  } else plan = { kind: 'send', recipients: checkRecipients(args.recipients, address) };
  const [b, i] = [await priv.balance(account, note.number || 1), await priv.info()];
  if (PRIVATE_STATE[b.state]) throw new Error(PRIVATE_STATE[b.state]);
  if (withdraw && i.fee != null && String(i.fee) !== String(PRIVATE_LIMITS.withdrawFee)) throw new Error('The service asks another fee for a withdrawal than this wallet knows. Nothing was signed. Update OysBio Wallet.');
  // An order that the service reported as not taken in, or that never got confirmed, had this number. If the number has
  // moved since, something was taken in after all: look first, so that nothing is paid twice.
  const before = note.said ? note.said.nonce : note.waiting ? note.waiting.order.nonce : null;
  if (before !== null && b.nonce > before) {
    await privateNote(address, { said: null, waiting: null });
    throw new Error('Nothing was signed. An order of this wallet was taken in since your last try, maybe that one. Look at the history first; if it is not there, review again.');
  }
  const order = priv.build(address, plan, b.nonce);
  const spends = priv.spends(order);
  if (spends > BigInt(b.balance)) throw new Error(`The private balance is ${formatAmount(b.balance)} OYS, and this needs ${formatAmount(spends)} OYS${withdraw ? ' with the fee' : ''}. Nothing was signed.`);
  const left = withdraw ? b.today.withdrawals : b.today.orders;
  if (left === 0) throw new Error(withdraw ? 'This wallet has used its withdrawals of today. The count starts again at 00:00 UTC. Nothing was signed.' : 'This wallet has used its private sends of today. The count starts again at 00:00 UTC. Nothing was signed.');
  if (!withdraw && b.today.recipients !== null && plan.recipients.length > b.today.recipients) throw new Error(`This wallet can pay ${b.today.recipients} more private recipients today. The count starts again at 00:00 UTC. Nothing was signed.`);
  if (withdraw && b.today.withdraw !== null && BigInt(plan.amount) > BigInt(b.today.withdraw)) throw new Error(`This wallet can withdraw ${formatAmount(b.today.withdraw)} OYS more today. The count starts again at 00:00 UTC. Nothing was signed.`);
  return { order, plan, balance: b.balance, after: String(BigInt(b.balance) - spends), spends: spends.toString() };
}
// hands an order over and keeps the notes: call inside privateLocked
async function privateSubmit(address, signed, again) {
  const was = { order: signed.order, signature: signed.signature, at: signed.at || Date.now(), state: 'waiting' };
  // the order is written down before it leaves: without that, a lost answer could be paid a second time
  if (!again && !(await privateNote(address, { waiting: was, said: null }))) throw new Error('Unlock the wallet first. Nothing was sent.');
  let r;
  try {
    r = await priv.submit(signed, { again, tries: again ? 2 : 5 });
  } catch (e) {
    // refused before it was taken in: nothing happened, but the number it used is remembered (see privateOrder)
    await privateNote(address, { waiting: null, said: { nonce: signed.order.nonce } });
    throw e;
  }
  await privateNote(address, r.state === 'final' ? { waiting: null, said: null } : { waiting: { ...was, state: r.state, problem: r.problem || '' } });
  return r;
}
// signs and hands over: `action` is the sentence the screen showed, and must be the one that is signed
async function privateSend(ctx, args) {
  return privateLocked(async () => {
    const { order, plan } = await privateOrder(ctx, args);
    const action = priv.action(order);
    if (args.action !== undefined && args.action !== action) throw new Error('What would be signed is not what the screen showed. Nothing was signed. Review again.');
    await privateStillOpen(ctx.address);
    const signature = await priv.signOrder(ctx.account, order);
    const r = await privateSubmit(ctx.address, { order, signature }, false);
    return { ...r, action, plan, deadline: order.deadline };
  });
}
// Less than the smallest deposit lies in the vault and belongs to nobody. The wallet goes by its own number, or by the
// service's when that one is larger.
const addSmallest = (i) => (i && i.minDeposit !== null && BigInt(i.minDeposit) > PRIVATE_LIMITS.minDeposit ? BigInt(i.minDeposit) : PRIVATE_LIMITS.minDeposit);
const addTooSmall = (least) => `Smallest amount to add: ${formatAmount(least)} ${NETWORKS.testnet.symbol}. Less than that is credited to nobody. Nothing was sent.`;
async function privateAddValue(args) {
  const amount = String((args && args.amount) || '');
  const problem = amountProblem(/^\d{1,27}$/.test(amount) ? BigInt(amount) : null);
  if (problem) throw new Error(problem);
  if (BigInt(amount) < PRIVATE_LIMITS.minDeposit) throw new Error(addTooSmall(PRIVATE_LIMITS.minDeposit));
  const i = await priv.info(true);
  if (i.state !== 'open') throw new Error(i.state === 'paused' ? 'Private transactions are paused at the moment. Nothing was sent.' : i.state === 'stopped' ? 'The validators have stopped and an operator has to look. Nothing was sent.' : 'Not enough validators answer at the moment. Nothing was sent. Try again in a few minutes.');
  if (!i.key) throw new Error('The validators have to sign the key of the private service first. Nothing was sent. Try again in a moment.');
  if (BigInt(amount) < addSmallest(i)) throw new Error(addTooSmall(addSmallest(i)));
  return BigInt(amount);
}
const privateShown = (w) => (w ? {
  state: w.state, problem: w.problem || '', at: w.at, kind: w.order.type === 'withdraw' ? 'withdraw' : 'send', action: priv.action(w.order),
  count: w.order.type === 'many' ? w.order.recipients.length : 1, order: priv.hash(w.order), expired: w.order.deadline < priv.time(),
} : null);

// the private page (private.html): version 2 of private transfers inside the wallet, with the proof made in this browser The page
// is the wallet's own and is bound to one of the two OysBio networks, whichever network the wallet is on. It can have four things
// signed and nothing else: the fixed key text of version 2 and the text that takes a version 1 balance back (private-guard.js,
// word for word), the registration of the private address, the way back of what waits in the vault to the same address, and a
// payment to the vault. The same guard that stands between a site and this key reads them here again. Anything else is refused,
// so a mistake in the page cannot sign more.
const PV_READ = new Set(['eth_getCode', 'eth_getBalance', 'eth_call', 'eth_blockNumber', 'eth_getTransactionReceipt']);
async function pvNet(key) {
  const l = await local();
  const n = (key === 'mainnet' || key === 'testnet') && networkByKey(key, l.customNetworks, l.rpcOverrides);
  if (!n || !PRIVATE_NETWORKS[n.id]) throw new Error('Private transfers run on OysBio Chain and its Testnet only.');
  return n;
}
async function pvAccount({ network, owner }) {
  const n = await pvNet(network);
  const { account, address } = await current();
  if (!account) throw new Error('The wallet is locked.');
  if (!owner || String(owner).toLowerCase() !== address.toLowerCase()) throw new Error('The wallet uses another account now. Nothing was signed.');
  return { n, account, address };
}
// the chat page: OysBio Chain or its Testnet (whichever the page is on), the selected account only a chat key that an account
// publishes is the one its own signature of the fixed text makes, never one of another account: that would tie the two accounts
// together on the chain for good
async function ownChatKey(account, address, c) {
  if (c.kind !== 'key') return;
  const mine = keysFrom(await account.signMessage({ message: chatKeyText(address) }), address); // = ownSeed(account, ownChatText(address))
  if (mine.bundleHex.toLowerCase() !== c.key) throw new Error('This is not the chat key of this account. Nothing was sent.');
}
async function ctAccount({ network, owner }) {
  const l = await local();
  const n = (network === 'mainnet' || network === 'testnet') && networkByKey(network, l.customNetworks, l.rpcOverrides);
  if (!n || !CHAT[n.id]) throw new Error('OysBio Chat runs on OysBio Chain and its Testnet only.');
  const { account, address } = await current();
  if (!account) throw new Error('The wallet is locked.');
  if (!owner || String(owner).toLowerCase() !== address.toLowerCase()) throw new Error('The wallet uses another account now. Nothing was signed.');
  return { n, account, address };
}
function pvDeposit(n, value) {
  const v = /^\d{1,27}$/.test(String(value)) ? BigInt(value) : 0n;
  if (v < PRIVATE_LIMITS.minDeposit) throw new Error(`At least ${formatAmount(PRIVATE_LIMITS.minDeposit)} ${n.symbol}. Nothing was sent.`);
  return { to: getAddress(PRIVATE_NETWORKS[n.id].vault), value: v };
}

// what a window sent as the account it showed must still be the account of the wallet, else nothing is signed OysBio Names: read
// straight from the contract over the network's own RPC (never from the explorer), so a name the wallet shows is what the chain
// says. The free relay only carries the signed request; the contract checks it.
const nameRead = (n, c, functionName, args = []) => reader(n).readContract({ address: c.contract, abi: NAMES_READ_ABI, functionName, args });
const namesCache = { key: '', at: 0, value: null };
// a held name as the popup gets it (contract 1.4.0): a bought name is permanent (never expires, never in grace, its expiry
// the exact decimal string of type(uint64).max so it never becomes a date); a free one has its expiry and grace flag
function heldName(name, expiry) {
  const permanent = isPermanentExpiry(expiry);
  return { name, expiry: shownExpiry(expiry), permanent, grace: !permanent && Number(expiry) <= Math.floor(Date.now() / 1000) };
}
// a free renewal (contract 1.4.0) is refused here before anything is signed: a bought name never expires, and the one free
// renewal per account per period opens at freeRenewalFrom
// contract 1.6.0: only the account that registered a free name renews it free; a received one is refused here (the contract would
// answer NotRegistrant) with the way to keep it: makePermanent, the fee once (nameTx 'permanent')
async function renewable(n, c, nm, address) {
  const [expiry, from] = await Promise.all([nameRead(n, c, 'expiryOf', [nm]), nameRead(n, c, 'freeRenewalFrom', [address])]);
  if (isPermanentExpiry(expiry)) throw new Error('This name was bought and never expires; it needs no renewal.');
  if (!expiry || Number(expiry) === 0) throw new Error('This account does not hold this name (or it was freed). Nothing was signed.');
  if (namesV16(await namesVersion(n, c)) && !(await isRegistrant(n, c, nm, address))) throw new Error(notRegistrantText(nm, Number(formatEther(await nameRead(n, c, 'fee'))).toLocaleString('en-US'), n.symbol));
  if (Number(from) > Math.floor(Date.now() / 1000)) throw new Error(`The free renewal opens on ${new Date(Number(from) * 1000).toISOString().slice(0, 10)}. Nothing was signed.`);
}
// contract 1.6.0: whether this account registered the free name (registrant of its token id)
async function isRegistrant(n, c, nm, address) {
  const r = await nameRead(n, c, 'registrant', [toHex(nameTokenId(nm), { size: 32 })]);
  return String(r).toLowerCase() === String(address).toLowerCase();
}
// contract 1.6.0: a name released in a block cannot be registered again in that block (RemintSameBlock), and a call in the
// block right after the release may still see it. Asked again once from the next block; any other error stays as it is.
async function nextBlockOnRemint(n, fn) {
  try { return await fn(); } catch (e) {
    if (!isRemintSameBlock(e)) throw e;
    await untilBlock(n, (await reader(n).getBlockNumber()) + 1n, 15);
    return fn();
  }
}
// the secrets of name reservations waiting for their registration (in memory only: a commitment is useless without its secret)
const nameCommits = new Map();
// the relay's rules (GET /api/names), or null when they cannot be read now (then the built-in commitBits apply)
async function namesInfo(c) {
  try {
    const r = await fetch(c.info, { credentials: 'omit', signal: AbortSignal.timeout(15000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}
// the relay's proof of work on a reservation where it asks for one: made here in the background, a few seconds; no work where
// none is needed (Testnet)
async function nameCommitWork(n, c, commitment, owner, info) {
  const { bits, day } = commitWorkOf(info, c, n.id);
  if (!bits) return { bits, day, body: {} };
  const { workDay, workNonce } = await mineCommitPow({ commitment, owner, chainId: n.id, contract: c.contract, bits, day });
  return { bits, day, body: { workDay, workNonce } };
}
// the names contract's VERSION, read from the chain. When it cannot be read nothing is signed or sent: the wallet never guesses
// which signature type or call the contract takes
async function namesVersion(n, c, what = 'signed') {
  const v = String(await nameRead(n, c, 'VERSION', []).catch(() => ''));
  if (!/^\d+\.\d+\./.test(v)) throw new Error(`Could not read the names contract; try again. Nothing was ${what}.`);
  return v;
}
// wait (at most secs seconds) until the network's chain has reached a block
async function untilBlock(n, ready, secs = 90) {
  for (let i = 0; i < secs && (await reader(n).getBlockNumber()) < ready; i++) await new Promise((s) => setTimeout(s, 1000));
}
const namesNow = async () => { const l = await local(); const n = netOf(l); return { l, n, c: namesOf(n) }; };
const sameAccount = (from, address) => { if (from != null && String(from).toLowerCase() !== String(address || '').toLowerCase()) throw new Error('The account changed in another window. Nothing was sent. Look at it again.'); };
const mediaCache = new Map();
// the actions of the hybrid-signature screens (every build; each one passes the runtime gate first)
const pqActions = () => ({
  // the one line on the home card: nothing (hidden), the label of an enrolled account, or the Enable offer. Light: one
  // cached oys_pqAccount answer and the genesis check, no key is made. vault: the coins still in this phrase's quantum vault
  // after the enrolment (the "Move vault balance into account" offer), else null.
  async pqLine() {
    const { l, s, account, address, index } = await current();
    if (!account) return { view: 'hidden' };
    const n = netOf(l);
    const info = await pqGate(n, address);
    if (!info) return { view: 'hidden', network: n.key };
    const view = pqViewOf(n, address, info, s.vault.accounts[index]);
    const out = { view, network: n.key, label: PQ_LABEL, detail: PQ_DETAIL };
    if (view !== 'hybrid') return out;
    let vault = null;
    if (QUANTUM_NETWORKS[n.key]) {
      const v = await quantumBalanceOf(n, s, index);
      if (v.state === 'ok' && BigInt(v.balance) > 0n) vault = { address: v.address, balance: v.balance, amount: formatEther(BigInt(v.balance)), symbol: n.symbol };
    }
    return { ...out, vault };
  },
  // "Move vault balance into account": the review of one vault transfer of all its coins to this account (only after the
  // account's enrolment, only when the user asks). The vault's own review (quantumQuote) runs unchanged.
  async pqVaultQuote({ network, from } = {}) {
    const { l, s, account, address, index } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = reviewedNet(l, { network }, true);
    const info = await pqGate(n, address);
    if (!info || !info.enrolled) throw new Error('This account does not use hybrid signatures on this network. Nothing was signed.');
    if (!QUANTUM_NETWORKS[n.key]) throw new Error(QUANTUM_ONLY);
    const v = await quantumBalanceOf(n, s, index, 15000);
    if (v.state !== 'ok' || BigInt(v.balance) === 0n) throw new Error('The quantum vault holds no coins. Nothing to move.');
    const amount = formatEther(BigInt(v.balance));
    const q = await uiActions.quantumQuote({ network: n.key, to: address, amount, vault: v.address });
    return { ...q, amount, to: address, symbol: n.symbol, network: n.key };
  },
  async pqVaultMove({ network, from, vault, amount, maxFee } = {}) {
    const { l, account, address } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = reviewedNet(l, { network }, true);
    const info = await pqGate(n, address);
    if (!info || !info.enrolled) throw new Error('This account does not use hybrid signatures on this network. Nothing was signed.');
    return uiActions.quantumSend({ network: n.key, to: address, amount, vault, maxFee: needShownFee(maxFee) });
  },
  async pqInfo() {
    const { l, s, account } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    return pqScreen(account, s.vault.accounts[Math.min(l.selected, s.vault.accounts.length - 1)].type, netOf(l));
  },
  // enrolment: a type 0x50 transaction to the address itself, value 0, carrying the ML-DSA-44 key (section 8.9, screen 1)
  async pqEnrol({ network, maxFee, checks, from }) {
    const { l, s, account, address } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = reviewedNet(l, { network }, true);
    if (!pqOn(n)) throw new Error('Hybrid signatures are not offered on this network. Nothing was sent.');
    const problem = enrolProblem(s.vault.accounts[Math.min(l.selected, s.vault.accounts.length - 1)]);
    if (problem) throw new Error(problem);
    if (neverEnrol(n, address)) throw new Error(NEVER_ENROL_TEXT);
    if (!Array.isArray(checks) || checks.length !== 2 || !checks.every((c) => c === true)) throw new Error('Tick both boxes first. Nothing was sent.');
    return { hash: await pqSend(account, n, { to: address, value: 0n }, { enrol: true }, needShownFee(maxFee)) };
  },
  // rotation: both the current and the next key sign
  async pqRotate({ network, maxFee, from }) {
    const { l, account, address } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = reviewedNet(l, { network }, true);
    return { hash: await pqSend(account, n, { to: address, value: 0n }, { rotate: true }, needShownFee(maxFee)) };
  },
});
const uiActions = {
  // same answer as state, but passive: the approval window a web page opens reloads itself, which is no use of the wallet
  async peek() {
    return viewState();
  },
  async state() {
    return viewState();
  },
  // hybrid signatures of the selected account: what the popup shows (hidden until the network's fork is active)
  ...pqActions(),
  // the first wallet: a new recovery phrase, an existing one, a private key, or a keystore file (JSON) with its password
  async create({ password, mnemonic, key, json, filePassword }) {
    if ((await local()).box) throw new Error('A wallet already exists in this browser.');
    if (typeof password !== 'string' || password.length < 8) throw new Error('Use a password of at least 8 characters.');
    let vault;
    let phrase = null;
    if (json) vault = newKeyVault(cleanKey((await decryptKeystore(json, filePassword)).key));
    else if (key) vault = newKeyVault(cleanKey(key));
    else {
      phrase = mnemonic ? cleanMnemonic(mnemonic) : newMnemonic();
      vault = newVault(phrase);
    }
    // in one turn: of two windows that create a wallet at the same moment, the second is refused and replaces nothing
    await boxTurn(async () => {
      if ((await local()).box) throw new Error('A wallet already exists in this browser.');
      const { box, keyRaw } = await createBox(password, vault);
      await L.set({ box, selected: 0, sites: {}, activity: [] });
      await S.set({ vault, keyRaw, touched: Date.now() });
    });
    return { mnemonic: mnemonic || key || json ? null : phrase };
  },
  async unlock({ password }) {
    if (!(await local()).box) throw new Error('No wallet yet.');
    // the box is opened and its key put in the session in the same turn as saves, upgrades and password changes, so a second
    // unlock can never write the key of a box that an upgrade or a new password has just replaced
    let l, data, keyRaw;
    await boxTurn(async () => {
      l = await local();
      if (!l.box) throw new Error('No wallet yet.');
      ({ data, keyRaw } = await openBox(String(password || ''), l.box));
      await S.set({ vault: data, keyRaw, touched: Date.now() });
    });
    // a vault made with fewer PBKDF2 rounds is sealed again with the current number (new salt, new key), together with what is
    // sealed under its key. Never allowed to fail the unlock: on any error the old box stays, and still opens.
    if (needsUpgrade(l.box)) await boxTurn(async () => {
      try {
        // the box must still be the one just opened and the session must still hold its key: otherwise the next unlock upgrades
        if (JSON.stringify((await local()).box) !== JSON.stringify(l.box)) return;
        const cur = await session();
        if (!cur.vault || cur.keyRaw !== keyRaw) return;
        data = cur.vault;
        const notes = await privateNotes();
        const marks = (await L.get('inboxSealed')).inboxSealed;
        let marksOpen = null;
        if (marks) { try { marksOpen = await openWithKey(keyRaw, marks); } catch { marksOpen = null; } }
        const fresh = await createBox(String(password || ''), data);
        const check = await openBox(String(password || ''), fresh.box); // the new box must open before it replaces the old one
        if (JSON.stringify(check.data) === JSON.stringify(data)) {
          // everything is sealed first; the box and the session key change together, and a failed session write puts the old box back
          // (a new box with the old session key would seal the vault under a key the password no longer gives)
          const sealedMarks = marksOpen ? await sealWithKey(fresh.keyRaw, marksOpen) : null;
          const sealedNotes = Object.keys(notes).length ? await sealWithKey(fresh.keyRaw, notes) : null;
          await L.set({ box: fresh.box, ...(sealedMarks ? { inboxSealed: sealedMarks } : {}) });
          try {
            await S.set({ keyRaw: fresh.keyRaw, ...(sealedNotes ? { [PRIVATE_STORE]: sealedNotes } : {}) });
            keyRaw = fresh.keyRaw;
          } catch (e) {
            await L.set({ box: l.box, ...(marks ? { inboxSealed: marks } : {}) });
            throw e;
          }
        }
      } catch { /* the old box stays */ }
    });
    await broadcast('accountsChanged', null);
    return {};
  },
  async lock() {
    await lock();
    return {};
  },
  async reveal({ password }) {
    const { data } = await openBox(String(password || ''), (await local()).box);
    return { mnemonic: data.mnemonic, phrases: (data.phrases || []).map((p) => ({ name: p.name, mnemonic: p.mnemonic })) };
  },
  async addAccount({ wallet } = {}) {
    await changeVault((vault) => ({ selected: addHdAccount(vault, Number(wallet) || 0) }));
    await broadcast('accountsChanged', null);
    return {};
  },
  // another wallet: a new recovery phrase (returned once so that it can be written down) or an imported one
  async addWallet({ mnemonic, name } = {}) {
    const nm = name && String(name).trim() ? cleanName(name) : null;
    if (!(await session()).vault) throw new Error('Unlock the wallet first.');
    const phrase = mnemonic ? cleanMnemonic(mnemonic) : newMnemonic();
    const { wallet } = await changeVault((vault) => {
      const selected = addPhrase(vault, phrase);
      const id = vault.accounts[selected].phrase || 0;
      if (nm) renameWallet(vault, id, nm);
      return { selected, wallet: walletsOf(vault).find((w) => w.id === id).name };
    });
    await broadcast('accountsChanged', null);
    return { mnemonic: mnemonic ? null : phrase, wallet };
  },
  // a private key from an Ethereum keystore file (JSON) and its password; neither the file nor the password is kept
  async importKeystore({ json, password, name }) {
    const nm = name && String(name).trim() ? cleanName(name) : null;
    if (!(await session()).vault) throw new Error('Unlock the wallet first.');
    const { key } = await decryptKeystore(json, password);
    const { address } = await changeVault((vault) => {
      const selected = addKeyAccount(vault, cleanKey(key));
      if (nm) renameAccount(vault, selected, nm);
      return { selected, address: signerOf(vault, selected).address };
    }, 'The wallet locked while the file was being decrypted. Unlock it and try again.');
    await broadcast('accountsChanged', null);
    return { address };
  },
  async importKey({ key, name }) {
    const nm = name && String(name).trim() ? cleanName(name) : null;
    await changeVault((vault) => {
      const selected = addKeyAccount(vault, cleanKey(key));
      if (nm) renameAccount(vault, selected, nm);
      return { selected };
    });
    await broadcast('accountsChanged', null);
    return {};
  },
  // names are kept in the encrypted vault; sites never see them
  async renameAccount({ index, name } = {}) {
    return changeVault((vault) => ({ name: renameAccount(vault, Number(index), name) }));
  },
  async renameWallet({ id, name } = {}) {
    const n = Number.isInteger(Number(id)) && Number(id) >= 0 && id !== '' && id !== null ? Number(id) : -1;
    return changeVault((vault) => ({ name: renameWallet(vault, n, name) }));
  },
  async select({ index }) {
    const s = await session();
    if (!s.vault || !s.vault.accounts[index]) throw new Error('No such account.');
    await L.set({ selected: index });
    await broadcast('accountsChanged', null);
    return {};
  },
  async setNetwork({ key }) {
    const l = await local();
    const n = networkByKey(key, l.customNetworks, l.rpcOverrides);
    if (!n) throw new Error('Unknown network.');
    await L.set({ network: key });
    await broadcast('chainChanged', chainHex(n));
    return {};
  },
  // the popup's "All networks" view (0.10.7): only a display choice, stored beside the network; sites see no change
  async setAllView({ on }) {
    await L.set({ allView: on === true });
    return {};
  },
  // ---- networks: add an EVM network, change the RPC of any network, remove an added one ----
  async addNetwork(args) {
    const l = await local();
    const n = checkCustomNetwork(args || {});
    const others = l.customNetworks.filter((x) => x.key !== n.key);
    if (others.length >= MAX_CUSTOM) throw new Error('The network list is full: remove one first.');
    await checkRpcChain(n.rpc, n.id);
    await L.set({ customNetworks: [...others, n] });
    return { network: n };
  },
  async setRpc({ key, rpc }) {
    const l = await local();
    const builtIn = NETWORKS[key];
    const added = l.customNetworks.find((x) => x.key === key);
    if (!builtIn && !added) throw new Error('Unknown network.');
    // the vault's genesis check runs again on the next RPC: it is kept per network and RPC address anyway
    for (const k of [...quantumGenesisSeen.keys()]) if (k.startsWith(`${key}|`)) quantumGenesisSeen.delete(k);
    const id = builtIn ? builtIn.id : added.id;
    if (!String(rpc || '').trim()) {
      // back to the built-in RPC (an added network always keeps one of its own)
      if (!builtIn) throw new Error('Enter the RPC address.');
      delete l.rpcOverrides[key];
      await L.set({ rpcOverrides: l.rpcOverrides });
      return {};
    }
    const url = checkRpcUrl(rpc);
    await checkRpcChain(url, id);
    if (builtIn) {
      l.rpcOverrides[key] = url;
      await L.set({ rpcOverrides: l.rpcOverrides });
    } else {
      await L.set({ customNetworks: l.customNetworks.map((x) => (x.key === key ? { ...x, rpc: url } : x)) });
    }
    if (l.network === key) await broadcast('chainChanged', '0x' + id.toString(16));
    return {};
  },
  async removeNetwork({ key }) {
    const l = await local();
    if (!l.customNetworks.some((x) => x.key === key)) throw new Error('Only networks you added can be removed.');
    delete l.tokens[key];
    await L.set({ customNetworks: l.customNetworks.filter((x) => x.key !== key), tokens: l.tokens, ...(l.network === key ? { network: 'mainnet' } : {}) });
    if (l.network === key) await broadcast('chainChanged', chainHex(NETWORKS.mainnet));
    return {};
  },
  async balance() {
    const { address, l } = await current();
    if (!address) return { balance: null };
    return { balance: formatEther(await reader(netOf(l)).getBalance({ address })) };
  },
  // For the amount shortcuts of the Send screen: the coin balance and what to keep back for the fee of a plain
  // transfer. The reserve is twice the highest fee the transfer can cost now, because the fee can move before the
  // transaction is sent; on OysBio Chain that is a tiny fraction of a coin.
  async spendable(args) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const c = reader(netOf(l));
    const to = isAddress(String((args && args.to) || '')) ? getAddress(args.to) : address;
    const [balance, fees, gas] = await Promise.all([
      c.getBalance({ address }),
      c.estimateFeesPerGas(),
      c.estimateGas({ account: address, to, value: 0n }).catch(() => 21000n),
    ]);
    const reserve = gas * (fees.maxFeePerGas || fees.gasPrice || 0n) * 2n;
    return { balance: balance.toString(), reserve: reserve.toString() };
  },
  // The Max chip of Send OYS with the combined balance: what the chosen source can send (core/combined.js maxSend). 'auto' =
  // account + vault minus the fees of both transactions; 'account' / 'vault' = that source only.
  // As for spendable, each fee is counted twice, so the review accepts the amount.
  async spendableTotal(args) {
    const { s, l, address, index } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = netOf(l);
    if (!QUANTUM_NETWORKS[n.key]) throw new Error('The combined balance is on OysBio Chain only.');
    const mode = ['auto', 'account', 'vault'].includes(args && args.mode) ? args.mode : 'auto';
    const c = reader(n);
    const to = isAddress(String((args && args.to) || '')) ? getAddress(args.to) : address;
    const [balance, fees, gas, vault] = await Promise.all([
      c.getBalance({ address }),
      feesOf(n),
      c.estimateGas({ account: address, to, value: 0n }).catch(() => 21000n),
      quantumBalanceOf(n, s, index, 15000),
    ]);
    const price = fees.maxFeePerGas || fees.gasPrice || 0n;
    const accFee = gas * price * 2n;
    const vaultFee = (qGasShown(Q_MIN_GAS_COIN) + (await pqExtraFor(n, address))) * price * 2n;
    const r = maxSend({ chainId: n.id, mode, symbol: n.symbol, account: { balance, fee: accFee }, vault: { ...vault, fee: vaultFee } });
    if (r.error) throw new Error(r.error);
    return { ...r, mode, account: balance.toString(), vault: vault.state === 'ok' ? vault.balance : null, chainId: n.id };
  },
  async quote(args) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = reviewedNet(l, args, false);
    return feeQuote(n, await buildSend(n, address, args), address);
  },
  async send(args) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(args && args.from, address);
    const n = reviewedNet(l, args, true);
    return { hash: await sendFrom(account, n, await buildSend(n, address, args), args.maxFee) };
  },
  // OysBio Names: the names of this wallet's accounts on the network in use ({ on: false } where there is no registry)
  async namesState({ fresh } = {}) {
    const { n, c } = await namesNow();
    if (!c) return { on: false };
    const s = await session();
    const list = s.vault ? publicAccounts(s.vault).map((a) => a.address) : [];
    const key = `${n.key}:${list.join(',')}`;
    if (!fresh && namesCache.key === key && Date.now() - namesCache.at < 60_000) return namesCache.value;
    let difficulty = c.difficulty, failed = 0;
    const names = {};
    await Promise.all([
      nameRead(n, c, 'difficulty').then((d) => { difficulty = Number(d); }).catch(() => {}),
      ...list.map((a) => nameRead(n, c, 'heldBy', [a]).then(([name, expiry]) => { if (name) names[a.toLowerCase()] = heldName(name, expiry); }).catch(() => { failed++; })),
    ]);
    const value = { on: true, network: n.key, chainId: n.id, contract: c.contract, difficulty, names, unread: failed > 0 };
    if (!failed) Object.assign(namesCache, { key, at: Date.now(), value });
    return value;
  },
  async nameStatus({ names } = {}) {
    const { n, c } = await namesNow();
    if (!c) throw new Error('Wallet names are not on this network.');
    const list = (Array.isArray(names) ? names : []).slice(0, 12).map((x) => normalizeName(x));
    return { list: await Promise.all(list.map(async (name) => {
      if (!isValidName(name)) return { name, status: 'invalid' };
      const [status, owner, expiry, conflict] = await nameRead(n, c, 'statusOf', [name]);
      return { name, status: NAME_STATUS[Number(status)] || 'invalid', owner, expiry: shownExpiry(expiry), permanent: isPermanentExpiry(expiry), conflict };
    })) };
  },
  // a name typed on Send: the address the contract gives for it now, or a plain error (nothing is guessed)
  async nameResolve({ name } = {}) {
    const { n, c } = await namesNow();
    if (!c) throw new Error('Wallet names are not on this network. Use the 0x address.');
    const nm = parseNameInput(name);
    if (!nm) throw new Error('Not a wallet name: 5 to 10 letters or digits.');
    const address = await nameRead(n, c, 'addressOf', [nm]);
    if (!address || /^0x0{40}$/i.test(address)) throw new Error(`No wallet holds the name ${nm} on ${n.name}. Check the spelling, or use the 0x address.`);
    return { name: nm, address: getAddress(address), network: n.key };
  },
  // step one of registering a name: a commitment that hides the name, sent by the relay; the secret stays here in the background.
  // Returns once the registration may follow (two blocks after the commitment).
  async nameCommit({ name, from, network } = {}) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = netOf(l);
    if (network && network !== n.key) throw new Error('The network changed. Nothing was sent.');
    const c = namesOf(n);
    if (!c) throw new Error('Wallet names are not on this network.');
    const nm = normalizeName(name);
    if (!isValidName(nm)) throw new Error('Not a wallet name: 5 to 10 letters or digits.');
    // hybrid signatures: no EIP-712 signature for the relay (section 8.11); the popup uses nameTx (direct) instead
    if (await pqEnrolledSender(account, n)) throw new Error(PQ_NAMES_RELAY_TEXT);
    const secret = newSecret();
    const commitment = nameCommitment(nm, address, secret, n.id, c.contract);
    // contract 1.5.0 relay: the account signs the request off-chain, so the reservation counts against this account only when it
    // really asked for it (the signature never goes on the chain and moves nothing). The Mainnet relay takes signed reservations
    // only and with its proof of work
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    const sig = await account.signTypedData(namesTypedData('commit', { chainId: n.id, contract: c.contract, commitment, owner: address, deadline }));
    const send = async (info) => {
      const work = await nameCommitWork(n, c, commitment, address, info);
      const res = await fetch(c.commit, { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ owner: address, commitment, deadline, sig, ...work.body }), signal: AbortSignal.timeout(60000) });
      return { r: res, j: await res.json().catch(() => ({})), work };
    };
    let { r, j, work } = await send(await namesInfo(c));
    // refused for its work (the relay's rules changed, or could not be read before): read them again and, when they now ask
    // for other work, send the same signed reservation once more with it
    if (r.status === 400 && /proof of work/i.test(String(j.error || ''))) {
      const info = await namesInfo(c);
      const w = info && commitWorkOf(info, c, n.id);
      if (w && (w.bits !== work.bits || w.day !== work.day)) ({ r, j } = await send(info));
    }
    if (!r.ok || !j.txHash) throw new Error(j.error || `The name service answered ${r.status}. Nothing changed.`);
    const rc = await reader(n).waitForTransactionReceipt({ hash: j.txHash, timeout: 90_000 });
    if (rc.status !== 'success') throw new Error('The reservation failed on the chain. Nothing changed.');
    // the registration must land at least two blocks after the commitment: wait until the chain is one block past that, so a node
    // of the relay one block behind still sees it ready and the first registration request is not refused as too new
    const ready = rc.blockNumber + BigInt(COMMIT_BLOCKS) + 1n;
    nameCommits.set(`${n.key}:${address.toLowerCase()}:${nm}`, { secret, at: Date.now(), ready });
    await untilBlock(n, ready);
    return { ok: true, name: nm };
  },
  // register, renew or release the selected account's name, free: the account signs (EIP-712), the relay sends it
  async nameAct({ action, name, powNonce, from, network } = {}) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = netOf(l);
    if (network && network !== n.key) throw new Error('The network changed. Nothing was signed.');
    const c = namesOf(n);
    if (!c) throw new Error('Wallet names are not on this network.');
    if (!['register', 'renew', 'release'].includes(action)) throw new Error('Unknown name action.');
    if (await pqEnrolledSender(account, n)) throw new Error(PQ_NAMES_RELAY_TEXT);
    // an account may hold several names: a release names the one it frees
    const nm = normalizeName(name);
    if (!isValidName(nm)) throw new Error('Not a wallet name: 5 to 10 letters or digits.');
    // the free relay takes only a first name: an account that holds one buys a further name itself (nameTx)
    if (action === 'register' && (await nameRead(n, c, 'registrationFee', [address])) > 0n) throw new Error('This account already has a primary name. A further name is bought from the account itself.');
    const worked = action !== 'release';
    if (worked && !/^\d{1,78}$/.test(String(powNonce ?? ''))) throw new Error('The proof of work is missing. Try again.');
    // contract 1.4.0: only a free name renews, free, once per account per period; a bought name never expires
    if (action === 'renew') await renewable(n, c, nm, address);
    const key = `${n.key}:${address.toLowerCase()}:${nm}`;
    const committed = action === 'register' ? nameCommits.get(key) : null;
    if (action === 'register' && (!committed || Date.now() - committed.at > 86_000_000)) throw new Error('This name was not reserved first (or the wallet was closed meanwhile). Start again.');
    const nonce = await nameRead(n, c, 'nonces', [address]);
    const deadline = Math.floor(Date.now() / 1000) + 3600;
    // contract 1.5.0 binds the reservation secret into the Register signature; 1.2.0-1.4.0 sign the older type without it. When
    // the version cannot be read nothing is signed
    const binds = action === 'register' && committed && namesV15(await namesVersion(n, c));
    // the chain is where the reservation may be revealed (nameCommit waited for it already; this covers a slow chain)
    if (action === 'register' && committed.ready) await untilBlock(n, committed.ready, 30);
    const typed = namesTypedData(action, { chainId: n.id, contract: c.contract, name: nm, owner: address, secret: binds ? committed.secret : undefined, powNonce: worked ? BigInt(powNonce) : 0n, nonce, deadline });
    const sig = await account.signTypedData(typed);
    const body = JSON.stringify({ action, owner: address, name: nm, deadline, powNonce: worked ? String(powNonce) : undefined, secret: committed ? committed.secret : undefined, sig });
    // a registration right after its reservation may still be a block too early for the relay's node: the same signed request
    // goes again a few seconds later (a refusal uses up nothing), RELAY_TRIES requests at most
    let r, j;
    for (let i = 1; ; i++) {
      r = await fetch(c.relay, { method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, body, signal: AbortSignal.timeout(60000) });
      j = await r.json().catch(() => ({}));
      if (r.ok || i >= RELAY_TRIES || !/still too new|RemintSameBlock|same block/.test(String(j.error || ''))) break;
      await new Promise((ok) => setTimeout(ok, 4000));
    }
    // the relay does not renew a name this account received by a transfer in its current period. The account renews it itself
    // (nameTx renew: still no fee, only the network fee); the popup asks first. The refused Renew signature could only renew this
    // account's own name, and runs out within the hour.
    if (action === 'renew' && r.status === 409) return { ownRenew: true, name: nm, text: j.error || 'The free relay does not renew this name. Renew it from this account (it pays the network fee).' };
    if (!r.ok || !j.txHash) throw new Error(j.error || `The name service answered ${r.status}. Nothing changed.`);
    if (committed) nameCommits.delete(key);
    const rc = await reader(n).waitForTransactionReceipt({ hash: j.txHash, timeout: 90_000 });
    if (rc.status !== 'success') {
      // only contract 1.5.0 can cancel unused signatures (useNonce); on 1.4.0 a signature runs out within the hour by itself
      const v15 = namesV15(await nameRead(n, c, 'VERSION', []).catch(() => ''));
      throw new Error(`The name transaction failed on the chain. Nothing changed. ${v15 ? 'If you think the signature could still be used later, cancel unused signatures on the Names screen.' : 'The signature runs out within the hour.'}`);
    }
    namesCache.key = '';
    const [held, expiry] = await nameRead(n, c, 'heldBy', [address]);
    return { hash: j.txHash, name: held, expiry: shownExpiry(expiry), done: action === 'release' ? 0 : shownExpiry(await nameRead(n, c, 'expiryOf', [nm]).catch(() => 0n)) };
  },
  // every name the selected account holds (contract 1.4.0): free names (an expiry, renewed free from freeRenewalFrom) and
  // bought names (permanent: never expire, never renewed), with what a further name costs (once)
  async nameHeld() {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = netOf(l), c = namesOf(n);
    if (!c) return { on: false };
    const [[names, expiries, total], [primary], regFee, fee, freeFrom, version] = await Promise.all([
      nameRead(n, c, 'namesOf', [address, 0n, 50n]), nameRead(n, c, 'heldBy', [address]), nameRead(n, c, 'registrationFee', [address]), nameRead(n, c, 'fee'), nameRead(n, c, 'freeRenewalFrom', [address]),
      nameRead(n, c, 'VERSION').then(String).catch(() => ''),
    ]);
    // contract 1.6.0: a free name renews free only for its registrant; a received free name that has not run out can be kept
    // forever for the fee, once (makePermanent). Before 1.6.0 every free name renews (renews true, keep false).
    const v16 = namesV16(version);
    const mine = await Promise.all(names.map((name, i) => (v16 && !isPermanentExpiry(expiries[i]) ? isRegistrant(n, c, name, address).catch(() => null) : true)));
    const list = names.map((name, i) => {
      const x = { ...heldName(name, expiries[i]), primary: name === primary };
      return { ...x, renews: !x.permanent && mine[i] === true, keep: v16 && !x.permanent && !x.grace && mine[i] === false };
    });
    // hybrid signatures: every name action goes from the account itself (nameTx), never through the relay (section 8.11)
    const direct = await pqEnrolledSender({ address }, n);
    return { on: true, network: n.key, address, direct, names: list, total: Number(total), primary: primary || '', registrationFee: formatEther(regFee), fee: formatEther(fee), freeRenewalFrom: Number(freeFrom), symbol: n.symbol,
      // contract 1.5.0 or later: cancel unused signatures (useNonce), the price follows the primary name, a received name never
      // becomes primary. false also when the version could not be read (the popup then offers less)
      version, v15: namesV15(version), v16 };
  },
  // what the account sends itself (contract 1.4.0): commit + register of a further name (with the fee, paid once: the name never
  // expires), the primary name, a transfer, and cancel: useNonce voids every name
  // signature of the account that is not used yet. There is no paid renewal: a free name renews free by the relay (nameAct), and
  // only a name the relay refuses is renewed here, with no coins. Without sign: the quote (network fee and the coins that go with
  // it). With sign: sent, but only with the network fee and the price the screen showed (price: the coins, maxFee: the network
  // fee), and for a transfer only to the address typed twice. Waits for the receipt.
  async nameTx({ action, name, to, again, powNonce, price, maxFee, from, network, sign: yes } = {}) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    const n = reviewedNet(l, { network }, true);
    const c = namesOf(n);
    if (!c) throw new Error('Wallet names are not on this network.');
    // cancel names no name: it uses up the account's signature counter
    const nm = action === 'cancel' ? '' : normalizeName(name);
    if (action !== 'cancel' && !isValidName(nm)) throw new Error('Not a wallet name: 5 to 10 letters or digits.');
    const key = `${n.key}:${address.toLowerCase()}:${nm}`;
    let fn, args, value = 0n, secret, abi = NAMES_WRITE_ABI;
    // an account with hybrid signatures takes its free name, renews and releases from the account itself (section 8.11)
    const direct = await pqEnrolledSender(account, n);
    if (action === 'cancel') {
      // only contract 1.5.0 has useNonce: on 1.4.0 (Testnet) the call would only revert
      if (!namesV15(await namesVersion(n, c, 'sent'))) throw new Error('Cancelling unused name signatures needs the names contract 1.5, which this network does not have. A name signature runs out within the hour by itself. Nothing was sent.');
      fn = 'useNonce'; args = [];
    } else if (action === 'commit') {
      secret = newSecret();
      fn = 'commit'; args = [nameCommitment(nm, address, secret, n.id, c.contract)];
    } else if (action === 'register') {
      const committed = nameCommits.get(key);
      if (!committed || !committed.own || Date.now() - committed.at > 86_000_000) throw new Error('This name was not reserved first (or the wallet was closed meanwhile). Start again.');
      if (!/^\d{1,78}$/.test(String(powNonce ?? ''))) throw new Error('The proof of work is missing. Try again.');
      value = await nameRead(n, c, 'registrationFee', [address]);
      if (value === 0n && !direct) throw new Error('The first name of an account is free: take it with the free way. Nothing was sent.');
      fn = 'register'; args = [nm, BigInt(powNonce), committed.secret];
    } else if (action === 'renew') {
      // only after the relay refused it: a free name, free of any fee, the network fee only
      if (!/^\d{1,78}$/.test(String(powNonce ?? ''))) throw new Error('The proof of work is missing. Try again.');
      await renewable(n, c, nm, address);
      fn = 'renew'; args = [nm, BigInt(powNonce)];
    } else if (action === 'permanent') {
      // contract 1.6.0: Keep forever. The holder of a free name that has not run out pays exactly the fee, once
      if (!namesV16(await namesVersion(n, c, 'sent'))) throw new Error('Keeping a name forever needs the names contract 1.6, which this network does not have. Nothing was sent.');
      const expiry = await nameRead(n, c, 'expiryOf', [nm]);
      if (isPermanentExpiry(expiry)) throw new Error('This name already never expires. Nothing was sent.');
      if (!expiry || Number(expiry) === 0) throw new Error('This account does not hold this name (or it was freed). Nothing was sent.');
      if (Number(expiry) <= Math.floor(Date.now() / 1000)) throw new Error('This name ran out: in its grace period it cannot be kept forever. Nothing was sent.');
      value = await nameRead(n, c, 'fee');
      fn = 'makePermanent'; args = [nm];
    } else if (action === 'release') {
      // the direct release (contract 1.3.0 and later): for an account with hybrid signatures, which cannot sign for the relay
      if (!direct) throw new Error('Free a name with the free way (the relay). Nothing was sent.');
      fn = 'release'; args = [nm]; abi = NAMES_RELEASE_ABI;
    } else if (action === 'primary') {
      fn = 'setPrimary'; args = [nm];
    } else if (action === 'transfer') {
      const t = String(to || '').trim();
      if (!isAddress(t, { strict: false })) throw new Error('Enter the full address to send the name to (0x and 40 characters).');
      if (String(again || '').trim().toLowerCase() !== t.toLowerCase()) throw new Error('The two addresses differ. Nothing was sent.');
      if (t.toLowerCase() === address.toLowerCase()) throw new Error('That is this account. Nothing was sent.');
      if (t.toLowerCase() === c.contract.toLowerCase()) throw new Error('That is the names contract itself: the name would be lost. Nothing was sent.');
      fn = 'safeTransferFrom'; args = [address, getAddress(t), nameTokenId(nm)];
    } else throw new Error('Unknown name action.');
    const tx = { to: getAddress(c.contract), data: encodeFunctionData({ abi, functionName: fn, args }), value };
    if (!yes) {
      // a commitment with a throwaway secret costs the same gas as the real one
      return { ...(await nextBlockOnRemint(n, () => feeQuote(n, tx, address))), action, name: nm, price: formatEther(value), symbol: n.symbol, direct, ...(action === 'renew' ? { powNonce: String(powNonce) } : {}) };
    }
    // never more coins than the screen showed (the fee is fixed in the contract; only a further name costs coins, once)
    if (String(price ?? '') !== formatEther(value)) throw new Error(`The price is now ${formatEther(value)} ${n.symbol}. Nothing was sent. Look at it again.`);
    const hash = await nextBlockOnRemint(n, () => sendFrom(account, n, tx, needShownFee(maxFee)));
    const rc = await reader(n).waitForTransactionReceipt({ hash, timeout: 90_000 });
    if (rc.status !== 'success') throw new Error('The name transaction failed on the chain. Nothing changed but the network fee.');
    namesCache.key = '';
    if (action === 'commit') {
      nameCommits.set(key, { secret, at: Date.now(), own: true });
      const ready = rc.blockNumber + BigInt(COMMIT_BLOCKS);
      for (let i = 0; i < 90 && (await reader(n).getBlockNumber()) < ready; i++) await new Promise((s2) => setTimeout(s2, 1000));
    }
    if (action === 'register') nameCommits.delete(key);
    // the reservations stay: a new signature can still finish them
    if (action === 'cancel') return { hash, name: '', expiry: 0, cancelled: true };
    if (action === 'release') return { hash, name: nm, expiry: 0, done: 0 };
    return { hash, name: nm, expiry: shownExpiry(await nameRead(n, c, 'expiryOf', [nm]).catch(() => 0n)) };
  },
  // OysBio DeFi: the token list (checked against the built-in contracts), a quote from the router, the swap
  // the private bridge: read only (the private balance and its proofs live in the OysBio app)
  async privateInfo() {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = netOf(l);
    return privateInfo(n.oysbio ? n : NETWORKS.mainnet);
  },
  // ---- the bridge between other chains, inside the wallet (core/bridge.js) ----
  async bridgeInfo() {
    const { address } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const now = Date.now();
    if (!bridgeCache.info || now - bridgeCache.at > 60000) bridgeCache = { info: await bridgeInfo(), at: now };
    return bridgeCache.info;
  },
  async bridgeBalance({ from }) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const info = bridgeCache.info || (await bridgeInfo());
    const a = (info.assets || []).find((x) => x.id === from);
    if (!a || !a.chainId) return { balance: null };
    const n = networkById(a.chainId, l.customNetworks, l.rpcOverrides);
    if (!n) return { balance: null };
    const c = reader(n);
    const balance = a.token ? await c.readContract({ address: a.token, abi: erc20Abi, functionName: 'balanceOf', args: [address] }) : await c.getBalance({ address });
    // the coin also pays the network fee: Max keeps a reserve for it (twice the fee of a plain transfer, at least)
    let reserve = 0n;
    if (!a.token) {
      const fees = await c.estimateFeesPerGas().catch(() => ({}));
      reserve = 2n * 250000n * (fees.maxFeePerGas || fees.gasPrice || 0n);
    }
    return { balance: balance.toString(), reserve: reserve.toString(), decimals: a.decimals, symbol: a.symbol, network: n.name };
  },
  async bridgeRoutes(args) {
    const { address } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const info = bridgeCache.info || (await bridgeInfo());
    if (!info.enabled) throw new Error(info.reason);
    return { routes: await bridgeRoutes({ mode: args.mode === 'private' ? 'private' : 'standard', from: String(args.from), to: String(args.to), amount: String(args.amount), routers: info.routers, usd: await bridgePrices() }) };
  },
  // a firm quote, checked, with the network fee of what will be signed; kept for "Confirm" for two minutes
  async bridgePrepare(args) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const info = bridgeCache.info || (await bridgeInfo());
    if (!info.enabled) throw new Error(info.reason);
    const recipient = String(args.recipient || '').trim() || address;
    const lost = await ownVaultBridgeProblem(recipient, (info.assets || []).find((a) => a.id === String(args.to)));
    if (lost) throw new Error(lost);
    const plan = await bridgePrepare({ info, mode: args.mode === 'private' ? 'private' : 'standard', router: String(args.router || ''), from: String(args.from), to: String(args.to), amount: String(args.amount), sender: address, recipient, estimates: Array.isArray(args.estimates) ? args.estimates : [], usd: await bridgePrices() });
    const n = networkById(plan.chainId, l.customNetworks, l.rpcOverrides);
    if (!n) throw new Error(`Add ${plan.fromChain} under Settings, Networks first.`);
    // the network fee: of the transfer itself (the approval, when one is needed, comes on top and is shown apart)
    let fee = null;
    try {
      const value = BigInt(plan.tx.value);
      const q = plan.approve ? await feeQuote(n, { to: plan.approve.token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [plan.approve.spender, BigInt(plan.approve.amount)] }) }, address) : await feeQuote(n, { to: plan.tx.to, data: plan.tx.data === '0x' ? undefined : plan.tx.data, value }, address);
      fee = { maxFee: q.maxFee, balance: q.balance, enough: q.enough, symbol: n.symbol, ofApprove: !!plan.approve };
      // with an approval, the bridge transfer gets its own cap, shown apart; it is estimated when the network can already do so,
      // else a fixed gas ceiling at today's price
      if (plan.approve) {
        const t = { to: plan.tx.to, data: plan.tx.data === '0x' ? undefined : plan.tx.data, value };
        let tq = null;
        try { tq = await feeQuote(n, t, address); } catch { tq = null; }
        fee.transferMaxFee = tq ? tq.maxFee : formatEther(BRIDGE_GAS_CEILING * perGas(await feesOf(n)));
      }
    } catch (e) {
      const m = e.shortMessage || e.message || '';
      fee = /insufficient|exceeds the balance|funds/i.test(m) ? { short: true, symbol: n.symbol } : { error: m.slice(0, 160), symbol: n.symbol };
    }
    const id = `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    // the fee that is shown bounds the transaction it was shown for
    await S.set({ bridgePlan: { id, at: Date.now(), plan, account: address.toLowerCase(), maxFee: fee && fee.maxFee ? fee.maxFee : null, transferMaxFee: fee && fee.transferMaxFee ? fee.transferMaxFee : null, ofApprove: !!plan.approve, priceAt: await priceAt(n).catch(() => null) } });
    return { id, plan: { ...plan, network: n.name }, fee };
  },
  async bridgeConfirm({ id }) {
    const { s, account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    const saved = (await S.get('bridgePlan')).bridgePlan;
    if (!saved || saved.id !== id || saved.account !== address.toLowerCase()) throw new Error('This review is no longer current. Review again.');
    if (Date.now() - saved.at > 120000) throw new Error('This quote is more than two minutes old. Review again for a fresh one.');
    await S.remove('bridgePlan');
    const p = saved.plan;
    // the bridge transfer is bounded by the fee shown for it, also after an approval
    const transferCap = saved.ofApprove ? saved.transferMaxFee : saved.maxFee;
    if (!SHOWN_FEE.test(String(transferCap ?? ''))) throw new Error('The network fee of this bridge could not be checked. Nothing was sent. Review again.');
    const n = networkById(p.chainId, l.customNetworks, l.rpcOverrides);
    if (!n) throw new Error(`Add ${p.fromChain} under Settings, Networks first.`);
    const c = reader(n);
    if (p.approve) {
      const have = await c.readContract({ address: p.approve.token, abi: erc20Abi, functionName: 'allowance', args: [address, p.approve.spender] });
      if (have < BigInt(p.approve.amount)) {
        // USDT on Ethereum refuses a new allowance over one that is not zero
        if (have > 0n) {
          const h0 = await approvalSent(n, sendFrom(account, n, { to: p.approve.token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [p.approve.spender, 0n] }) }, saved.ofApprove ? saved.maxFee : undefined, saved.priceAt), 'Nothing was bridged.');
          await c.waitForTransactionReceipt({ hash: h0, timeout: 180000 });
        }
        const h1 = await approvalSent(n, sendFrom(account, n, { to: p.approve.token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [p.approve.spender, BigInt(p.approve.amount)] }) }, saved.ofApprove ? saved.maxFee : undefined, saved.priceAt), 'Nothing was bridged.');
        const r1 = await c.waitForTransactionReceipt({ hash: h1, timeout: 180000 });
        if (r1.status !== 'success') throw new Error('The approval failed. Nothing was bridged.');
      }
      if (Date.now() - saved.at > 300000) throw new Error('The approval took so long that the quote is too old. Nothing was bridged and the approval stays: review again for a fresh quote.');
    }
    const sent = {};
    const hash = await sendFrom(account, n, { to: p.tx.to, data: p.tx.data && p.tx.data !== '0x' ? p.tx.data : undefined, value: BigInt(p.tx.value) }, transferCap, saved.priceAt).catch(orUnsure(sent));
    // followed under Transfers also when the answer was lost: the coins may be on their way
    const job = {
      router: p.router, mode: p.mode, hash, chainId: p.chainId, track: p.track || {}, depositAddress: p.depositAddress || null, from: p.from, to: p.to, amount: p.amount,
      amountOut: p.amountOut, minOut: p.minOut, recipient: p.recipient, fromSymbol: p.fromSymbol, toSymbol: p.toSymbol, fromChain: p.fromChain, toChain: p.toChain,
      fromDecimals: p.fromDecimals, toDecimals: p.toDecimals, explorer: n.explorer || '', created: Date.now(), state: 'run', label: sent.unsure ? 'Not confirmed' : 'Sent', outTx: null,
    };
    const prev = (await L.get('bridgeJobs')).bridgeJobs || [];
    await L.set({ bridgeJobs: [job, ...prev].slice(0, 20) });
    if (sent.unsure) throw sent.unsure;
    return { hash, job };
  },
  async bridgeJobs() {
    const { address } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    let jobs = (await L.get('bridgeJobs')).bridgeJobs || [];
    const open = jobs.filter((j) => !BRIDGE_TERMINAL.includes(j.state) && Date.now() - j.created < 3 * 86400000).slice(0, 5);
    const fresh = await Promise.all(open.map((j) => bridgeStatus(j).then((s) => ({ hash: j.hash, s })).catch(() => null)));
    if (fresh.some(Boolean)) {
      jobs = jobs.map((j) => { const f = fresh.find((x) => x && x.hash === j.hash); return f ? { ...j, state: f.s.state, label: f.s.label || j.label, outTx: f.s.outTx || j.outTx } : j; });
      await L.set({ bridgeJobs: jobs });
    }
    return { jobs: jobs.slice(0, 6).map((j) => ({ ...j, trackUrl: bridgeTrackUrl(j) })) };
  },
  async swapInfo() {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    return dexInfo(netOf(l));
  },
  async swapQuote(args) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = reviewedNet(l, args, false);
    // no price of gas, no review: what is confirmed must have a fee that was shown
    const [q, at] = await Promise.all([quoteSwap(n, address, args || {}), priceAt(n)]);
    const gas = (await Promise.all(swapTxs(n, address, q, 0n).map((tx) => gasFor(n, address, tx)))).reduce((s, g) => s + g, 0n);
    return { ...q, priceAt: at, maxFee: formatEther(gas * BigInt(at)) };
  },
  async swap(args) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(args && args.from, address);
    const n = reviewedNet(l, args, true);
    // a fresh quote at the moment of sending; the swap must still give at least the minimum the user reviewed
    const q = await quoteSwap(n, address, args || {});
    if (q.impact > MAX_IMPACT) throw new Error('The price impact is above 15%. Swap a smaller amount.');
    const at = needShownPrice(args && args.priceAt);
    const reviewed = /^\d{1,78}$/.test(String((args && args.minOut) || '')) ? BigInt(args.minOut) : null;
    if (reviewed != null && reviewed > BigInt(q.minOut) && q.kind === 'swap') q.minOut = reviewed.toString();
    const txs = swapTxs(n, address, q, BigInt(Math.floor(Date.now() / 1000) + 20 * 60));
    const c = reader(n);
    let approveHash = null;
    let hash = null;
    for (const tx of txs) {
      const sending = sendFrom(account, n, tx, undefined, at);
      const h = await (tx.approval ? approvalSent(n, sending, 'Nothing was swapped.') : sending);
      if (tx.approval) {
        approveHash = h;
        const r = await c.waitForTransactionReceipt({ hash: h, timeout: 120000 });
        if (r.status !== 'success') throw new Error('The approval failed. Nothing was swapped.');
      } else hash = h;
    }
    // no receipt in time is not a failure: an error alone would invite a second swap
    const r = await c.waitForTransactionReceipt({ hash, timeout: 120000 }).catch(() => { throw new SentUnsure(n, hash, `The swap was sent (${hash.slice(0, 10)}…), but the network has not confirmed it yet. Look at Activity before you swap again, or it could be done twice.`, 'Sent, not confirmed yet'); });
    if (r.status !== 'success') throw new Error(`The swap was cancelled by the contract: the price moved beyond your tolerance. Nothing was swapped (transaction ${hash.slice(0, 10)}…).`);
    return { hash, approveHash, amountIn: q.amountIn, amountOut: q.amountOut, fromSymbol: q.fromSymbol, toSymbol: q.toSymbol, fromDecimals: q.fromDecimals, toDecimals: q.toDecimals, kind: q.kind };
  },
  // ---- the quantum vault (0.7.3) ----
  // what the vault screen shows: where the vault is (or will be), whether it exists, its balance, its keys, a signed
  // transfer that is still waiting. Nothing secret: the master stays in this worker.
  async quantumInfo() {
    const { s, l, account, address, index } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    const n = netOf(l);
    const w = quantumWalletOf(s.vault, index);
    const base = { network: n.key, networkName: n.name, symbol: n.symbol, wallet: w ? w.name : null, wallets: walletsOf(s.vault).length, payer: address, explorer: n.explorer || '', version: VAULT_VERSION, testnet: !!n.testnet, trial: !n.testnet };
    if (!QUANTUM_NETWORKS[n.key]) return { ...base, available: false };
    if (!w) return { ...base, available: true, noPhrase: true };
    const c = reader(n);
    await quantumGenesis(n, c);
    // every derivation a release has used: the newest vault that exists is shown, the others are listed
    const [list, payerBalance, fees] = await Promise.all([quantumVaults(c, w, n), c.getBalance({ address }), c.estimateFeesPerGas().catch(() => ({}))]);
    const shownVault = quantumPick(list);
    const v = shownVault.v;
    const others = list.filter((x) => x.deployed && x !== shownVault).map((x) => x.v.address);
    const price = fees.maxFeePerGas || fees.gasPrice || 0n;
    const extra = await pqExtraFor(n, address);
    const out = { ...base, available: true, address: v.address, others, payerBalance: payerBalance.toString() };
    if (!shownVault.deployed) {
      let gas = 900000n;
      try {
        gas = await c.estimateContractGas({ account, address: CREATEX, abi: CREATEX_ABI, functionName: 'deployCreate2', args: [createxSalt(0), v.initCode] });
        gas += (gas * 30n) / 100n;
      } catch { /* the shown fee stays an upper bound */ }
      const fee = gas * price;
      // feeShown binds the creation too: quantumCreate refuses when the fee went above what this screen showed
      return { ...out, deployed: false, fee: fee.toString(), feeShown: fee.toString(), enough: payerBalance >= fee };
    }
    const ctx = await quantumContext({ network: n.key, vault: v.address }, true);
    // read only: the journal is written by the signing actions alone, inside quantumLocked
    const j = await quantumJournal(ctx.jkey);
    const waiting = j.e[String(ctx.nonce)];
    const [balance, held] = await Promise.all([
      c.getBalance({ address: v.address }),
      portfolio(n, v.address, l.tokens[l.network] || []).then((p) => p.tokens.filter((t) => BigInt(t.balance) > 0n)).catch(() => []),
    ]);
    return {
      ...out, deployed: true, nonce: ctx.nonce, keyOk: ctx.keyOk, balance: balance.toString(), tokens: held,
      pending: waiting ? await quantumDescribe(n, waiting) : null,
      // a key this browser used before whose record is gone: it never signs again (the vault needs its old transfer)
      spent: !waiting && ctx.nonce <= j.max,
      // a waiting transfer is sent with the gas its own minimum needs (quantumSign), so the shown fee counts that
      feeShown: ((qGasShown(waiting ? BigInt(waiting.minGas || 0) : 0n) + extra) * price).toString(), enough: payerBalance >= (qGasShown(waiting ? BigInt(waiting.minGas || 0) : 0n) + extra) * price,
    };
  },
  // creates the vault through CreateX (CREATE2): its address follows from the recovery phrase alone
  async quantumCreate(args) {
    return quantumLocked(async () => {
      const { s, l, account, index } = await current();
      if (!account) throw new Error('Unlock the wallet first.');
      const n = reviewedNet(l, args, true);
      if (!QUANTUM_NETWORKS[n.key]) throw new Error(QUANTUM_ONLY);
      const w = quantumWalletOf(s.vault, index);
      if (!w) throw new Error(QUANTUM_PHRASE);
      const c = reader(n);
      await quantumGenesis(n, c);
      const v = quantumVault(w, n);
      if (args && args.vault !== undefined && !same(args.vault, v.address)) throw new Error('The selected account changed while you were reviewing: this is another vault. Nothing was sent.');
      const code = await c.getCode({ address: v.address });
      if (code && code !== '0x') return { address: v.address, hash: null, already: true };
      // a vault of 0.2.0 only where its pinned reference vault has the pinned code
      if (v.derivation === VAULT_V2.id) {
        const ref = v2Reference(n.key);
        const problem = v2CodeProblem(n.key, ref ? await c.getCode({ address: ref.address }) : null);
        if (problem) throw new Error(problem);
      }
      const deploy = { address: CREATEX, abi: CREATEX_ABI, functionName: 'deployCreate2', args: [createxSalt(0), v.initCode] };
      const { result } = await c.simulateContract({ account, ...deploy });
      if (!same(result, v.address)) throw new Error('CreateX would place the vault at another address than this wallet expects. Nothing was sent.');
      const shown = shownWei(args && args.feeShown);
      if (!shown) throw new Error('Look at the vault screen again: the fee it shows is the most this creation may cost. Nothing was sent.');
      const hash = await sendFrom(account, n, { to: CREATEX, data: encodeFunctionData(deploy) }, shown);
      await c.waitForTransactionReceipt({ hash, timeout: 120000 });
      // someone else may have created the very same vault first (same code, same keys): it counts as created
      const after = await c.getCode({ address: v.address });
      if (!after || after === '0x') throw new Error(`The vault was not created (transaction ${hash.slice(0, 10)}…).`);
      return { address: v.address, hash };
    });
  },
  // the fee and the checks of a vault transfer, before anything is signed; a public signature of the current key made
  // elsewhere is recorded here already, so that the review refuses a different transfer
  async quantumQuote(args) {
    return quantumLocked(async () => {
      const ctx = await quantumContext(args, false);
      if (!ctx.keyOk) throw new Error(`The vault's current key is not key #${ctx.nonce} of these words. Nothing can be signed.`);
      const call = await quantumCall(ctx, args || {});
      const j = await quantumAdopt(ctx, await quantumJournal(ctx.jkey));
      const waiting = j.e[String(ctx.nonce)];
      if (waiting && !sameCall(waiting, call)) {
        throw new Error(waiting.found
          ? `Key #${ctx.nonce} has already signed another transfer, sent from another browser or device (transaction ${String(waiting.hash).slice(0, 10)}…). Nothing was signed. Open the vault and send that one first ("Send it now").`
          : `A signed transfer is waiting for key #${ctx.nonce}. Send it first ("Send it now" on the vault screen): a one-time key never signs two different transfers.`);
      }
      if (!waiting && ctx.nonce <= j.max) throw new Error(`Key #${ctx.nonce} of this vault has signed in this browser before, and that record is gone. It will not sign again. Nothing was signed.`);
      const fees = await ctx.c.estimateFeesPerGas();
      // a payer with hybrid signatures sends the execute as type 0x50: one ML-DSA-44 signature more (pqSend adds it)
      const maxFee = (qGasShown(call.minGas) + (await pqExtraFor(ctx.n, ctx.address))) * (fees.maxFeePerGas || fees.gasPrice || 0n);
      const bal = await ctx.c.getBalance({ address: ctx.address });
      // this browser has never signed for a vault that has signed before (a new browser, a reinstall): the lookup above had to
      // succeed, and the review says what it cannot see
      const fresh = j.max < 0 && ctx.nonce > 0;
      // the lookup trusts the RPC; one the user set instead of the built-in one can hide a signature from it
      const customRpc = !!(ctx.l.rpcOverrides && ctx.l.rpcOverrides[ctx.n.key]);
      return { maxFee: formatEther(maxFee), payerBalance: formatEther(bal), enough: bal >= maxFee, key: ctx.nonce, vault: ctx.v.address, fresh, customRpc };
    });
  },
  // `vault` is the address the review showed: the transfer is signed only by that vault
  async quantumSend(args) {
    if (!args || !args.vault) throw new Error('Review again: this screen did not say which vault it was for. Nothing was signed.');
    return quantumLocked(async () => {
      const ctx = await quantumContext(args, true);
      return quantumSign(ctx, await quantumCall(ctx, args), false, args.maxFee);
    });
  },
  // sends the transfer the current key has already signed (after a failure, a closed popup, a restart, or one sent
  // from another browser that did not run)
  async quantumResend(args) {
    if (!args || !args.vault) throw new Error('Open the vault again: this screen did not say which vault it was for. Nothing was sent.');
    return quantumLocked(async () => {
      const ctx = await quantumContext(args, true);
      const e = (await quantumJournal(ctx.jkey)).e[String(ctx.nonce)];
      if (!e) throw new Error('No signed transfer is waiting.');
      return quantumSign(ctx, { to: getAddress(e.to), value: BigInt(e.value), data: e.data, minGas: BigInt(e.minGas) }, true, shownWei(args.feeShown));
    });
  },
  // ---- one wallet (0.10.8): the account and its quantum vault as one OYS balance, on the same network only ----
  async oysTotal() {
    const { s, l, address, index } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = netOf(l);
    const c = reader(n);
    const [account, vault] = await Promise.all([c.getBalance({ address }).then(String).catch(() => null), quantumBalanceOf(n, s, index, ALL_WAIT, address)]);
    return { network: n.key, chainId: n.id, symbol: n.symbol, ...combinedOys({ chainId: n.id, account, vault }), trial: !n.testnet, vaultAddress: vault.address || null };
  },
  // the review of one payment from the combined balance: where each part comes from and the fees, nothing signed
  async quoteTotal(args) {
    const { p, vq, vault, accFee } = await totalPlan(args || {});
    const fromAccount = BigInt(p.fromAccount), fromVault = BigInt(p.fromVault);
    const accMax = fromAccount > 0n ? accFee : 0n;
    const vaultMax = fromVault > 0n ? parseEther(vq.maxFee) : 0n;
    return {
      split: true, mode: args.mode || 'auto', fromAccount: formatEther(fromAccount), fromVault: formatEther(fromVault),
      maxFee: formatEther(accMax), vaultMaxFee: formatEther(vaultMax), totalFee: formatEther(accMax + vaultMax),
      vault: fromVault > 0n ? vault.address : null, key: vq ? vq.key : null, fresh: !!(vq && vq.fresh), customRpc: !!(vq && vq.customRpc), trial: vault.trial !== false, enough: true,
    };
  },
  // sends what quoteTotal showed. The vault part goes FIRST: it is the part that can still be refused (the lookup, the
  // journal, a call that fails inside the vault). If it fails, the account part is not sent, so no part leaves alone.
  // The account part is a plain transfer, checked again before the vault part (balance for both fees).
  async sendTotal(args) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(args && args.from, address);
    const n = reviewedNet(l, args, true);
    if (!QUANTUM_NETWORKS[n.key]) throw new Error('The combined balance is on OysBio Chain only. Nothing was sent.');
    const fromAccount = parseEther(String(args.fromAccount || '0'));
    const fromVault = parseEther(String(args.fromVault || '0'));
    if (fromAccount + fromVault !== parseEther(String(args.amount))) throw new Error('Review again: the parts do not add up to the amount. Nothing was sent.');
    if (fromVault > 0n && !args.vault) throw new Error('Review again: this screen did not say which vault it was for. Nothing was sent.');
    if (args.mode === 'account' && fromVault > 0n) throw new Error('Review again. Nothing was sent.');
    if (args.mode === 'vault' && fromAccount > 0n) throw new Error('Review again. Nothing was sent.');
    const accMax = fromAccount > 0n ? parseEther(String(args.maxFee || '0')) : 0n;
    const vaultMax = fromVault > 0n ? parseEther(String(args.vaultMaxFee || '0')) : 0n;
    const bal = await reader(n).getBalance({ address });
    if (bal < fromAccount + accMax + vaultMax) throw new Error('The account balance changed while you were reviewing. Nothing was sent. Review again.');
    let vaultPart = null;
    if (fromVault > 0n) {
      vaultPart = await uiActions.quantumSend({ network: n.key, to: args.to, amount: formatEther(fromVault), vault: args.vault, maxFee: args.vaultMaxFee });
      if (!vaultPart.success) return { vault: vaultPart, account: null, stopped: true };
    }
    if (fromAccount === 0n) return { vault: vaultPart, account: null };
    try {
      const hash = await sendFrom(account, n, await buildSend(n, address, { to: args.to, amount: formatEther(fromAccount) }), args.maxFee);
      return { vault: vaultPart, account: { hash } };
    } catch (e) {
      if (!vaultPart) throw e;
      if (e instanceof SentUnsure) throw new SentUnsure(n, e.hash, `The vault part was sent (${vaultPart.hash.slice(0, 10)}…). The network did not answer for the account part (${e.hash.slice(0, 10)}…), so it may have been sent too. It is in Activity as pending: look there before you send it again, or it could be paid twice.`);
      return { vault: vaultPart, account: null, accountError: `${e.message || e}`.slice(0, 200) };
    }
  },
  async portfolio() {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    return portfolio(netOf(l), address, l.tokens[l.network] || []);
  },
  // every network at once for the all view (0.10.7), each through its own RPC as on its own page; a network that does
  // not answer within ALL_WAIT is left out and counted. Nothing is stored.
  async portfolioAll(args) {
    const { address, l, s, index } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const list = allViewNetworks(allNetworks(l.customNetworks, l.rpcOverrides), !!(args && args.test === true));
    const parts = await Promise.all(list.map(async (n) => {
      let timer;
      const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error('late')), ALL_WAIT); });
      try {
        const [pf, vault] = await Promise.all([Promise.race([portfolio(n, address, l.tokens[n.key] || [], { nfts: false, rpc: { timeout: ALL_WAIT, retryCount: 0 } }), late]), quantumBalanceOf(n, s, index, ALL_WAIT, address)]);
        return { key: n.key, vault: vault.state === 'none' ? undefined : { state: vault.state, chainId: vault.chainId, balance: vault.balance }, pf: { balance: pf.balance, tokens: pf.tokens.map((t) => ({ address: t.address, symbol: t.symbol, name: t.name, decimals: t.decimals, balance: t.balance, logo: t.logo || null })) } };
      } catch {
        return { key: n.key, failed: true };
      } finally { clearTimeout(timer); }
    }));
    return { parts };
  },
  // ---- private transactions (0.8.0) ----
  // what the Private screen shows: the balance as the service reports it, what the validators last signed for this
  // account, withdrawals on their way, and an order that is not confirmed yet
  async privateState(args) {
    const [l0, s0] = await Promise.all([local(), session()]);
    const n0 = netOf(l0);
    if (n0.key !== 'testnet') return { available: false, networkName: n0.name };
    if (await privateEnded()) return { available: true, ended: true };
    const a0 = s0.vault && s0.vault.accounts[Math.min(l0.selected, s0.vault.accounts.length - 1)];
    if (a0 && !['hd', 'key'].includes(a0.type)) return { available: true, keyless: PRIVATE_KEYLESS };
    const { account, address } = await privateContext(args, false);
    const note = (await privateNotes())[address.toLowerCase()] || {};
    try {
      const b = await priv.balance(account, note.number || 1);
      await privateStillOpen(address);
      return { available: true, address, ...b, waitingOrder: privateShown(note.waiting) };
    } catch (e) {
      if (e.code === 'key') return { available: true, address, needKey: true };
      throw e;
    }
  },
  // first use of an account: its history key is made here and the public half registered
  async privateOpen(args) {
    const { account, address } = await privateContext(args, true);
    const number = await priv.open(account);
    await privateNote(address, { number });
    return {};
  },
  async privateHistory(args) {
    const { account, address } = await privateContext(args, false);
    const note = (await privateNotes())[address.toLowerCase()] || {};
    const h = await priv.history(account, note.number || 1, { before: args && args.before, limit: 20 });
    await privateStillOpen(address);
    const name = (a) => (a ? getAddress(a) : a); // as addresses are written everywhere else in the wallet
    return { ...h, items: h.items.map((e) => ({ ...e, from: name(e.from), to: name(e.to), ...(e.recipients ? { recipients: e.recipients.map(([a, v]) => [name(a), v]) } : {}) })) };
  },
  // everything the confirmation shows; nothing is signed here
  async privateReview(args) {
    const ctx = await privateContext(args, true);
    const { order, plan, balance, after, spends } = await privateOrder(ctx, args || {});
    const recipients = plan.kind === 'withdraw' ? [[getAddress(order.to), order.amount]] : (order.type === 'many' ? order.recipients : [[order.to, order.amount]]).map(([a, v]) => [getAddress(a), v]);
    return { kind: plan.kind, action: priv.action(order), recipients, total: recipients.reduce((t, [, v]) => t + BigInt(v), 0n).toString(), fee: order.fee || null, balance, after, spends, from: ctx.address };
  },
  async privateSend(args) {
    if (!args || typeof args.action !== 'string') throw new Error('Review again: this screen did not say what is signed. Nothing was signed.');
    return privateSend(await privateContext(args, true), args);
  },
  // the same signed order once more: it can never pay twice
  async privateAgain(args) {
    const { address } = await privateContext(args, true);
    return privateLocked(async () => {
      const w = ((await privateNotes())[address.toLowerCase()] || {}).waiting;
      if (!w) return { state: 'none' };
      const r = await privateSubmit(address, w, true);
      return { ...r, action: priv.action(w.order) };
    });
  },
  // OYS into the private balance: an ordinary, visible transaction to the vault. Only while the service is there and its
  // key is signed by the validators: the vault has no key, so coins sent to it without the service would stay there.
  async pvState() {
    const { l, s, address, index } = await current();
    return { exists: !!l.box, unlocked: !!address, address, name: address ? publicAccounts(s.vault)[index].name : '' };
  },
  async pvText({ network, owner, data }) {
    const { n, account, address } = await pvAccount({ network, owner });
    const h = isHex(data) ? historyTextRequest(data, PRIVATE_ORIGIN) : null;
    if (!h || h.refuse) throw new Error((h && h.refuse) || 'This is not a text of private transfers. Nothing was signed.');
    if (h.claim ? n.key !== 'testnet' : !h.shielded || h.chainId !== n.id || h.owner !== address.toLowerCase()) throw new Error('This text is for another account or another network. Nothing was signed.');
    // signed over the text the wallet writes itself (core/own-keys.js): the same bytes, so the same keys; also for an
    // address with hybrid signatures, which gives sites no other off-chain signature (docs/hybrid-pq-accounts.md 8.12)
    return { signature: await ownSeed(account, ownPrivateText(h)) };
  },
  // without sign: what it is, for the question of the page; with sign: the signature
  async pvOrder({ network, owner, typed, sign: yes }) {
    const { n, account, address } = await pvAccount({ network, owner });
    let asked;
    try { asked = JSON.parse(typed); } catch { throw new Error('This order cannot be read. Nothing was signed.'); }
    const v = privateTyped(asked, PRIVATE_ORIGIN);
    if (!v || v.refuse) throw new Error((v && v.refuse) || 'This is not an order of private transfers. Nothing was signed.');
    const back = v.kind === 'withdraw' && v.recipients[0][0].toLowerCase() === v.from;
    if (!(v.kind === 'address' || back)) throw new Error('This page cannot have that signed. Nothing was signed.');
    if (v.from !== address.toLowerCase() || Number(v.typed.domain.chainId) !== n.id) throw new Error('This order is for another account or another network. Nothing was signed.');
    if (!yes) return { kind: v.kind, from: address, amount: back ? formatAmount(v.total) : null };
    const { EIP712Domain, ...types } = v.typed.types;
    return { signature: await account.signTypedData({ domain: v.typed.domain, types, primaryType: v.typed.primaryType, message: v.typed.message }) };
  },
  async pvAddQuote(args) {
    const { n, address } = await pvAccount(args), tx = pvDeposit(n, args.value);
    return { ...(await feeQuote(n, tx, address)), amount: formatAmount(tx.value) };
  },
  async pvAdd(args) {
    const { n, account } = await pvAccount(args);
    const tx = pvDeposit(n, args.value), shown = needShownFee(args.maxFee);
    return { hash: await sendFrom(account, n, tx, shown) };
  },
  async pvRead({ network, method, params }) {
    if (!PV_READ.has(method)) throw new Error('This page cannot ask the network that.');
    return { result: await reader(await pvNet(network)).request({ method, params }) };
  },
  // ---- the chat inside the wallet (0.10.0): the fixed key text of the selected account, word for word, and two calls of the chat contract of
  // the page's network (core/chat-guard.js). The page asks the user before ctSend, with the fee that ctQuote gave; that fee bounds it.
  async ctText({ network, owner, data }) {
    const { account, address } = await ctAccount({ network, owner });
    let text = null;
    try { text = isHex(data) ? hexToString(data) : null; } catch { text = null; }
    if (text !== ownChatText(address)) throw new Error('This is not the text that opens OysBio Chat for this account. Nothing was signed.');
    return { signature: await ownSeed(account, ownChatText(address)) }; // the wallet's own text (core/own-keys.js, 8.12)
  },
  async ctQuote(args) {
    const { n, account, address } = await ctAccount(args), c = chatCall(n.id, args.data, args.value);
    await ownChatKey(account, address, c);
    return { ...(await feeQuote(n, { to: getAddress(CHAT[n.id]), data: args.data, value: c.value }, address)), kind: c.kind, to: c.to, public: c.public, amount: formatEther(c.value) };
  },
  async ctSend(args) {
    const { n, account, address } = await ctAccount(args), c = chatCall(n.id, args.data, args.value);
    await ownChatKey(account, address, c);
    const shown = needShownFee(args.maxFee);
    return { hash: await sendFrom(account, n, { to: getAddress(CHAT[n.id]), data: args.data, value: c.value }, shown) };
  },
  // ---- what came in (0.10.0, watch.js) ----
  async inboxList() {
    const { address } = await current();
    const [list, settings] = await Promise.all([watch.list(address || null), watch.settings()]);
    const desktop = await alertsAllowed();
    return { list, settings: { ...settings, desktop: settings.desktop && desktop, sync: await mailSync.isOn() } };
  },
  async inboxRead({ network, view }) {
    const { address } = await current();
    const n = network === 'testnet' ? NETWORKS.testnet : network === 'mainnet' ? NETWORKS.mainnet : null;
    return { list: await watch.read({ chainId: n ? n.id : undefined, view: ['chat', 'private', 'mail'].includes(view) ? view : 'all', account: address || null }) };
  },
  async inboxClear() {
    await watch.clear();
    return { list: [] };
  },
  // watch: look for what comes in; desktop: alerts of the computer (the popup asks the browser for the permission first)
  async alertsSet({ watch: on, desktop, mail: mailOn }) {
    const may = await alertsAllowed();
    const now = await watch.set({ watch: on !== false, desktop: !!desktop && may, ...(mailOn === undefined ? {} : { mail: mailOn !== false }) });
    hookAlerts();
    if (now.watch) watch.look().catch(() => {});
    if (now.watch && now.mail !== false) mail.look().catch(() => {});
    return { settings: { ...now, sync: await mailSync.isOn() } };
  },
  // ---- the Email tab (0.10.21, mail-watch.js): letters read from the chain with the account's own mail keys. Their state in OysBio Mail
  // (0.10.22, mail-sync.js): read, starred, in Trash, as on email.oys.bio, asked with a signed request at most once a minute ----
  async mailList({ start, refresh } = {}) {
    const r = await mail.list({ start: start === true, refresh: refresh === true });
    return { mail: await mailSync.dress(r, { refresh: refresh === true }) };
  },
  async mailOpen({ key } = {}) {
    if (typeof key !== 'string' || !/^0x[0-9a-f]{64}:\d{1,6}$/.test(key)) throw new Error('This message is no longer here.');
    const r = await mail.open({ key });
    if (r && r.message) await mailSync.opened(key).catch(() => {});
    return r;
  },
  // read, unread, to Trash (delete), back from Trash, star, of one letter or several: kept in the wallet at once, sent to email.oys.bio
  // a moment later when "Sync with OysBio Mail" is on (0.10.22)
  async mailMark({ keys, action } = {}) {
    if (!MAIL_ACTIONS.includes(action)) throw new Error('Unknown action.');
    if (!Array.isArray(keys) || !keys.length || keys.length > MAIL_IDS_MAX || !keys.every((k) => typeof k === 'string' && MAIL_ID_RE.test(k))) throw new Error('This message is no longer here.');
    return { mail: await mailSync.mark({ keys, action }) };
  },
  async mailSyncSet({ on } = {}) {
    return mailSync.setOn(on !== false);
  },
  async privateAddQuote(args) {
    const { n, address } = await privateContext(args, true);
    const value = await privateAddValue(args);
    return feeQuote(n, { to: getAddress(PRIVATE_VAULT), value, gas: 21000n }, address);
  },
  async privateAdd(args) {
    const { n, account } = await privateContext(args, true);
    const value = await privateAddValue(args);
    const shown = needShownFee(args.maxFee);
    return { hash: await sendFrom(account, n, { to: getAddress(PRIVATE_VAULT), value, gas: 21000n }, shown) };
  },
  async activityFeed() {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    if (!netOf(l).oysbio) return { rows: null, address, local: true };
    try {
      return { rows: await activity(netOf(l), address), address };
    } catch {
      return { rows: null, address };
    }
  },
  // the receipts of the wallet's own pending entries (0.10.20): the popup asks a few times while it shows one; each look is
  // bounded (core/activity-status.js) and passive (it does not keep the wallet unlocked). hash: the send the popup waits for.
  async activityCheck({ hash } = {}) {
    const { address } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const want = typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash) ? hash : undefined;
    await lookActivity(want).catch(() => {});
    const l = await local();
    const e = want ? l.activity.find((a) => same(a.hash, want)) : null;
    return { activity: l.activity.filter((a) => a.network === l.network), state: e ? activityState(e) : null };
  },
  async nftMedia({ token, tokenId, kind }) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    if (!isAddress(String(token || '')) || !/^\d{1,80}$/.test(String(tokenId)) || !['ERC-721', 'ERC-1155'].includes(kind)) throw new Error('Unknown NFT.');
    const key = `${l.network}:${String(token).toLowerCase()}:${tokenId}`;
    if (mediaCache.size > 80) mediaCache.clear();
    if (!mediaCache.has(key)) mediaCache.set(key, nftMedia(netOf(l), { token, tokenId: String(tokenId), kind }).catch(() => ({ image: null })));
    return await mediaCache.get(key);
  },
  async addToken({ address }) {
    const l = await local();
    const t = await tokenInfo(netOf(l), address);
    const list = (l.tokens[l.network] || []).filter((x) => x.address !== t.address);
    if (list.length >= 40) throw new Error('The token list is full: remove one first.');
    l.tokens[l.network] = [...list, t];
    await L.set({ tokens: l.tokens });
    return { token: t };
  },
  async removeToken({ address }) {
    const l = await local();
    l.tokens[l.network] = (l.tokens[l.network] || []).filter((x) => x.address.toLowerCase() !== String(address).toLowerCase());
    await L.set({ tokens: l.tokens });
    return {};
  },
  async disconnect({ origin }) {
    const l = await local();
    delete l.sites[origin];
    await L.set({ sites: l.sites });
    await broadcast('accountsChanged', null);
    return {};
  },
  async preview({ id }) {
    const { s, address, l } = await current();
    const p = s.pending[id];
    if (p && p.kind === 'private' && address) {
      // the same checks as for a send of the wallet itself; what they say is for the user only
      if (p.payload.network !== l.network) return {};
      try {
        const r = await uiActions.privateReview({ kind: 'send', recipients: p.payload.recipients, network: l.network, from: address });
        return { review: { action: r.action, balance: r.balance, after: r.after } };
      } catch (e) {
        return { reviewError: e.message };
      }
    }
    if (!p || p.kind !== 'tx' || !address) return {};
    if (p.payload.network !== l.network) return { quoteError: 'The wallet is on another network than this request.' };
    const n = netOf(l);
    let describe = null;
    try {
      const tx = dappTx(p.payload.tx, address, n);
      describe = await describeCall(n, tx).catch(() => null);
      const nmNote = nameCallNote(describeLocal(tx), namesOf(n), tx);
      if (nmNote) describe = { ...(describe || {}), nameNote: nmNote };
      return { describe, quote: await feeQuote(n, tx, address) };
    } catch (e) {
      return { describe, quoteError: e.shortMessage || e.message, priceAt: await priceAt(n).catch(() => null) };
    }
  },
  async resolve({ id, approve, maxFee, priceAt: at, from }) {
    const { l, account, address } = await current();
    // from: the account the window showed. Another one chosen meanwhile is not connected and signs nothing; the request stays.
    if (approve) sameAccount(from, address);
    // claimed before anything else happens
    const p = await inLine(async () => {
      const { pending } = await session();
      const x = pending[id];
      if (!x) throw new Error('This request is no longer waiting.');
      if (atWork.has(id)) throw new Error('This request is being carried out already.');
      const away = (x.kind === 'tx' || x.kind === 'watch' || x.kind === 'private' || x.kind === 'pqSafe') && x.payload.network !== l.network;
      if (approve && !away && !x.working && !account) throw new Error('Unlock the wallet first.');
      const lost = !!x.working;
      x.working = true;
      atWork.add(id);
      await S.set({ pending });
      return { ...x, lost };
    });
    let keep = false;
    const done = async () => inLine(async () => {
      const { pending } = await session();
      if (keep && pending[id]) delete pending[id].working;
      else delete pending[id];
      atWork.delete(id);
      await S.set({ pending });
    });
    let out;
    let told = null; // what only the user is told, when the site gets less
    const sent = {}; // sent.unsure: the network's answer was lost (SentUnsure); the site has the hash, the user is told
    // a transaction or a token is bound to the network the site asked on: if the wallet is on another one now, nothing is sent or
    // added there. A request without a network (none should exist) is treated the same way.
    const moved = (p.kind === 'tx' || p.kind === 'watch' || p.kind === 'private' || p.kind === 'pqSafe') && p.payload.network !== l.network;
    // the browser stopped the wallet while it carried this request out: nobody knows how far it came, so it is neither
    // done again nor called "rejected"
    if (p.kind === 'pqRefused') out = rpcError(4100, 'This address uses hybrid signatures: the wallet does not sign off-chain messages or typed data for it. Nothing was signed.');
    else if (p.lost) out = E.internal('The wallet was stopped while it carried out this request. It may have been sent: look at the activity of the account before you try again.');
    else if (!approve) out = E.rejected();
    else if (moved) {
      const was = networkByKey(p.payload.network, l.customNetworks, l.rpcOverrides);
      out = E.internal(`The wallet changed network after this request (asked on ${was ? was.name : 'another network'}, now on ${netOf(l).name}). Nothing was sent: ask again from the site.`);
    } else {
      try {
        if (!account) throw new Error('Unlock the wallet first.');
        // a site signs or sends only with an account it was connected for (the user may have picked another account while the
        // request waited)
        const sites = bindLegacy(l.sites, p.origin, address);
        if ((p.kind === 'sign' || p.kind === 'typed' || p.kind === 'tx' || p.kind === 'private' || p.kind === 'pqSafe') && !isAllowed(sites, p.origin, address)) {
          out = E.internal('This site is not connected for the account selected now. Nothing was signed or sent: connect it with this account first.');
        } else if (p.kind === 'connect') {
          // connected for the account selected now, not for every account in the wallet
          l.sites = allow(l.sites, p.origin, address);
          await L.set({ sites: l.sites });
          out = { result: p.payload.permissions ? [{ parentCapability: 'eth_accounts' }] : [address] };
        } else if ((p.kind === 'sign' || p.kind === 'typed' || p.kind === 'private' || p.kind === 'tx') && p.payload.who && p.payload.who !== address.toLowerCase()) {
          // asked while locked, or the user picked another account since: never sign with an account the site did not name
          out = E.internal(`This request is for account ${p.payload.who.slice(0, 6)}…${p.payload.who.slice(-4)}, not the account selected now. Nothing was signed.`);
        } else if (((p.kind === 'typed' && !sitePoolUnlockOnly(p.payload.typed, p.origin)) || (p.kind === 'sign' && !siteKeyTextOnly(historyTextRequest(p.payload.data, p.origin), chatTextRequest(p.payload.data, p.origin), address, mailTextRequest(p.payload.data, p.origin)))) && (await pqRefuses(account, netOf(l)))) {
          // the address enrolled while the request waited: nothing is signed (section 8.9), except a fixed key text of
          // the chat, the private balance or OysBio Mail for this address from its own site, or the private pool unlock (8.12)
          out = rpcError(4100, 'This address uses hybrid signatures: the wallet does not sign off-chain messages or typed data for it. Nothing was signed.');
        } else if (p.kind === 'pqSafe') {
          if (!p.payload.who || p.payload.who !== address.toLowerCase()) throw new Error('This request is for another account. Nothing was sent.');
          const hash = await pqSend(account, netOf(l), { to: p.payload.safe, data: p.payload.data, value: 0n }, {}, needShownFee(maxFee || p.payload.fee));
          out = rpcError(4100, `Approved on chain instead (approveHash, transaction ${hash}): this address uses hybrid signatures and signs no Safe transaction off chain. No signature was made.`);
        } else if (p.kind === 'sign') {
          // asked again here, with the account that signs: the text of the private history is signed for the app only
          const h = historyTextRequest(p.payload.data, p.origin);
          // the text of OysBio Chat likewise: app.oys.bio and the explorers only, and only for the account it names (0.10.0)
          const ct = chatTextRequest(p.payload.data, p.origin);
          // the texts of OysBio Mail likewise: email.oys.bio only, for the account they name; a mailbox statement only for this wallet's own mail key (0.10.21)
          const mt = mailTextRequest(p.payload.data, p.origin);
          if (h && (h.refuse || (!h.claim && h.owner !== address.toLowerCase()))) out = E.internal(h.refuse || 'This text is for another account. Nothing was signed.');
          else if (ct && (ct.refuse || ct.owner !== address.toLowerCase())) out = E.internal(ct.refuse || 'This text is for another account. Nothing was signed.');
          else if (mt && (mt.refuse || mt.owner !== address.toLowerCase())) out = E.internal(mt.refuse || 'This text is for another account. Nothing was signed.');
          else if (mt && mt.kind === 'create' && (await mail.ownHash(account, address)) !== mt.bundleHash) out = E.internal('This mailbox statement names a mail key that is not this account\'s own: whoever holds it could read your mail. Nothing was signed.');
          else {
            out = { result: await account.signMessage({ message: { raw: p.payload.data } }) };
            if (h && !h.claim) told = { secret: true };
          }
        } else if (p.kind === 'typed') {
          const v = privateTyped(p.payload.typed, p.origin);
          if (v && v.refuse) throw new Error(v.refuse);
          const nmt = namesTyped(p.payload.typed, p.origin);
          if (nmt && nmt.refuse) throw new Error(nmt.refuse);
          if (v && !v.anyone && v.from !== address.toLowerCase()) throw new Error('This order is for another account. Nothing was signed.');
          if (v && v.kind === 'key' && (await priv.key(account, v.number)).publicKey !== v.key) throw new Error('This is not the history key of this account: whoever made it could read your private history. Nothing was signed.');
          if (v) {
            const { EIP712Domain, ...types } = v.typed.types;
            out = { result: await account.signTypedData({ domain: v.typed.domain, types, primaryType: v.typed.primaryType, message: v.typed.message }) };
          } else out = { result: await account.signTypedData(readTyped(p.payload.typed).typed) };
        } else if (p.kind === 'private') {
          // the wallet signs the order, hands it over and checks the receipt. The site learns only that it went through
          // (or that it did not): no balance, no reason.
          try {
            const r = await privateSend({ account, address }, { kind: 'send', recipients: p.payload.recipients });
            out = { result: { state: r.state === 'final' ? 'final' : 'waiting', order: r.order } };
            told = { done: { state: r.state, action: r.action, signers: r.signers || 0, problem: r.problem || '', order: r.order } };
          } catch (e) {
            out = E.internal('The private transaction was not sent.');
            told = { error: e.message || 'The private transaction was not sent.' };
          }
        } else if (p.kind === 'watch') {
          await uiActions.addToken({ address: p.payload.token.address });
          out = { result: true };
        } else if (p.kind === 'addChain') {
          const { network: add } = await uiActions.addNetwork({ ...p.payload.network, chainId: p.payload.network.id });
          await uiActions.setNetwork({ key: add.key });
          out = { result: null };
        } else if (p.kind === 'switchChain') {
          if (!networkByKey(p.payload.network, l.customNetworks, l.rpcOverrides)) throw new Error('This network is no longer in the wallet.');
          await uiActions.setNetwork({ key: p.payload.network });
          out = { result: null };
        } else if (p.kind === 'tx') {
          const tx = dappTx(p.payload.tx, address, netOf(l));
          const d = describeLocal(tx);
          await ownVaultInTx(netOf(l), tx);
          out = { result: await sendFrom(account, netOf(l), tx, maxFee, at).catch(orUnsure(sent)) };
          if (d && !d.permit2 && !d.owner && (d.action === 'approve' || (d.action === 'approveAll' && d.approved))) {
            const who = address.toLowerCase();
            const byNet = (l.approvals[l.network] = l.approvals[l.network] || {});
            const entry = d.action === 'approve' ? { kind: 'token', token: d.tokenAddress, spender: d.spender } : { kind: 'all', token: d.contract, spender: d.operator };
            byNet[who] = [...(byNet[who] || []).filter((x) => !(x.kind === entry.kind && x.token.toLowerCase() === entry.token.toLowerCase() && x.spender.toLowerCase() === entry.spender.toLowerCase())), entry].slice(-80);
            await L.set({ approvals: l.approvals });
          }
        } else out = E.internal('Unknown request.');
      } catch (e) {
        // nothing was signed: the request stays, with the new fee on the screen
        if (e instanceof FeeMoved) { keep = true; await done(); throw e; }
        if (e instanceof SentUnsure) sent.unsure = e;
        out = E.internal(e.shortMessage || e.message || 'The request failed.');
      }
    }
    await done();
    toRequester(p, { type: 'oys-rpc-result', id: p.reqId, ...out });
    if (approve && p.kind === 'connect' && out.result) toRequester(p, { type: 'oys-event', event: 'accountsChanged', data: null });
    if (sent.unsure) return { error: sent.unsure.message, unsure: sent.unsure.unsure, result: out.result || null };
    if (told && told.secret) return { error: null, result: null }; // the signature that opens the history goes to the app alone
    return { error: (told && told.error) || (out.error ? out.error.message : null), result: out.result || null, ...(told && told.done ? { done: told.done } : {}) };
  },
  changePassword({ current: old, next }) {
    return boxTurn(async () => {
      const l = await local();
      const { data, keyRaw: oldKey } = await openBox(String(old || ''), l.box);
      if (typeof next !== 'string' || next.length < 8) throw new Error('Use a new password of at least 8 characters.');
      const { box, keyRaw } = await createBox(next, data);
      const notes = await privateNotes();
      // the marks of what was read are sealed under the box key too: sealed again, or they would read as unread
      const marks = (await L.get('inboxSealed')).inboxSealed;
      let sealedMarks = null;
      if (marks) { try { sealedMarks = await sealWithKey(keyRaw, await openWithKey(oldKey, marks)); } catch { sealedMarks = null; } }
      // the Email tab's states too (0.10.21), in an activity turn with the new session key: a mail look checks the session key in its own
      // turn before it writes (mail-watch.js commit), so none writes a state under the old key after this
      await activityTurn(async () => {
        const mails = await mail.resealed(oldKey, keyRaw);
        const syncs = await mailSync.resealed(oldKey, keyRaw);
        await L.set({ box, ...(sealedMarks ? { inboxSealed: sealedMarks } : {}), ...mails, ...syncs });
        await S.set({ vault: data, keyRaw, ...(Object.keys(notes).length ? { [PRIVATE_STORE]: await sealWithKey(keyRaw, notes) } : {}) });
      });
      return {};
    });
  },
  async setAutoLock({ minutes }) {
    if (!AUTO_LOCK_CHOICES.includes(Number(minutes))) throw new Error('Unknown lock time.');
    await L.set({ autoLock: Number(minutes) });
    return {};
  },
  // the currency balances are shown in (0.7.0): one of the list in market-assets.json
  async setFiat({ code }) {
    if (!MARKET.fiats.some((f) => f.code === code)) throw new Error('Unknown currency.');
    await L.set({ fiat: code });
    return {};
  },
  // market prices for the value of balances: GET /api/prices of the OysBio explorer (CoinGecko behind it, cached
  // there). Only the list of coins is asked for, never an address. Kept a minute here; on failure the last answer.
  async prices() {
    const t = Date.now();
    if (priceCache.body && t - priceCache.at < 60000) return priceCache.body;
    try {
      const p = await mainnetApi('/prices');
      if (!p || typeof p !== 'object' || !p.assets || typeof p.assets !== 'object' || !p.fiat || typeof p.fiat !== 'object') throw new Error('bad answer');
      // fiatStale: the exchange rates were not refreshed for an hour (the dollar prices may still be fresh)
      priceCache.body = { source: String(p.source || ''), stale: !!p.stale, fiatStale: p.fiatStale === true, updatedAt: Number(p.updatedAt) || null, readAt: t, fiat: p.fiat, assets: p.assets };
      priceCache.at = t;
    } catch (e) {
      if (!priceCache.body) throw new Error('Prices are not available right now.');
      // the last answer, marked as old, with the time it was read
      return { ...priceCache.body, stale: true, readAt: priceCache.at };
    }
    return priceCache.body;
  },
  async approvals() {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    const n = netOf(l);
    return approvals(n, address, (l.approvals[l.network] || {})[address.toLowerCase()] || []);
  },
  // the network fee of a Revoke, shown before it is sent
  async revokeQuote({ from, kind, token, spender, network }) {
    const { address, l } = await current();
    if (!address) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    if (!isAddress(String(token || '')) || !isAddress(String(spender || ''))) throw new Error('Unknown permission.');
    return feeQuote(reviewedNet(l, { network }, true), revokeCall({ kind: kind === 'all' ? 'all' : 'token', token, spender }), address);
  },
  async revoke({ from, kind, token, spender, network, maxFee }) {
    const { account, address, l } = await current();
    if (!account) throw new Error('Unlock the wallet first.');
    sameAccount(from, address);
    if (!isAddress(String(token || '')) || !isAddress(String(spender || ''))) throw new Error('Unknown permission.');
    const n = reviewedNet(l, { network }, true);
    return { hash: await sendFrom(account, n, revokeCall({ kind: kind === 'all' ? 'all' : 'token', token, spender }), needShownFee(maxFee)) };
  },
  // in line with ask(): a request that came while the window was closing itself was written down, found the window still there, and
  // then waited without any window
  async closing() {
    return inLine(async () => {
      const s = await session();
      if (Object.keys(s.pending).some((id) => !atWork.has(id))) return { stay: true };
      await S.set({ windowId: null });
      return { stay: false };
    });
  },
  async reset({ confirm }) {
    if (confirm !== 'RESET') throw new Error('Type RESET to confirm.');
    // the quantum vault's journals stay (they hold no secret): restored with the same words, a one-time key that has already
    // signed a transfer still refuses to sign a different one. Inside quantumLocked: a vault transfer that is being signed
    // finishes its journal first.
    // Inside activityTurn too: a receipt look that is writing its result finishes first, so it cannot put the erased wallet's
    // entries back afterwards. Nested this way round: nothing that holds
    // an activity turn waits for quantumLocked.
    await quantumLocked(() => activityTurn(async () => {
      const all = await L.get(null);
      const keep = Object.fromEntries(Object.entries(all).filter(([k]) => k === QJ_LEGACY || k.startsWith(QJ_PREFIX)));
      // the Email tab's sealed state goes with L.clear(); a mail look under way writes nothing after this (mail-watch.js commits in activityTurn)
      mailSync.forget();
      mail.forget();
      await L.clear();
      await S.clear();
      locks++;
      quantumCache.clear();
      priv.clear();
      // what lock() forgets goes here too: the BIP-39 seeds and ML-DSA keys of the erased phrases, and the hybrid-account answers
      // and own vault addresses that belonged to them
      pqKeys.clear();
      pqCache.clear();
      ownVaults = { key: '', map: null };
      if (Object.keys(keep).length) await L.set(keep);
    }));
    await watch.show([]); // the list of what came in went with the session
    await broadcast('accountsChanged', null);
    return {};
  },
};

// An answer goes to the document that asked, never to whatever page the tab shows by then: a site that opened the real dApp in a
// window it controls could otherwise navigate that window to itself before the user approves, and receive the dApp's sign-in
// signature.
function toRequester(p, msg) {
  chrome.tabs.sendMessage(p.tabId, msg, p.documentId ? { documentId: p.documentId } : undefined).catch(() => {});
}

const ask = (kind, origin, tabId, reqId, payload, documentId) => inLine(async () => {
  const s = await session();
  const mine = Object.values(s.pending).filter((p) => p.origin === origin);
  if (mine.length >= MAX_PENDING_PER_SITE) return E.busy();
  const id = crypto.randomUUID();
  s.pending[id] = { kind, origin, tabId, documentId: documentId || null, reqId, payload, at: Date.now() };
  await S.set({ pending: s.pending });
  let open = false;
  if (s.windowId != null) {
    try {
      await chrome.windows.update(s.windowId, { focused: true, state: 'normal' }); // also when it was minimised
      open = true;
    } catch {
      open = false;
    }
  }
  if (!open) {
    const w = await chrome.windows.create({ url: chrome.runtime.getURL('popup.html?approve=1'), type: 'popup', width: 380, height: 640 });
    await S.set({ windowId: w.id });
  }
  return { pending: true };
});

const READ_ONLY = /^(eth|net|web3)_[A-Za-z]+$/;
// private_* and oys_...Private...: one of them sends (and always asks), the others would read and are never answered
const PRIVATE_RPC = /^(private_|oys_\w*private)/i;
const MAX_CALL_DATA = 400000; // characters of hex: four times the largest contract a network takes
const NEVER = new Set(['eth_sign', 'eth_signTransaction', 'eth_signTypedData', 'eth_signTypedData_v1', 'eth_signTypedData_v3', 'eth_coinbase', 'eth_mining', 'eth_getEncryptionPublicKey', 'eth_decrypt']);

async function handleRpc(msg, sender) {
  let origin;
  try {
    // the browser's own record of the page's origin where it has one (Chrome 80+), else the URL's
    if (sender.origin === 'null') return E.unsupported('this page'); // a sandboxed frame has no origin of its own; its URL must not stand in for one
    origin = sender.origin || new URL(sender.url).origin;
  } catch {
    return E.internal('Unknown page.');
  }
  if (!/^https?:\/\//.test(origin) || !sender.tab) return E.unsupported('this page');
  if (msg.method === 'oys_hello') return { result: await dropStale(sender) };
  const method = String(msg.method || '');
  const params = Array.isArray(msg.params) ? msg.params : msg.params == null ? [] : [msg.params];
  const { l, address } = await current();
  const n = netOf(l);
  // connected means connected for the selected account. A site connected by wallet 0.7.4 or earlier (one permission for every
  // account) is bound to the account in use now. While the wallet is locked a site connected for any account may still ask (the
  // popup asks to unlock), and resolve() checks the account once it is open.
  if (address && isLegacy(l.sites, origin)) {
    l.sites = bindLegacy(l.sites, origin, address);
    await L.set({ sites: l.sites });
  }
  const connected = address ? isAllowed(l.sites, origin, address) : isLegacy(l.sites, origin) || siteAccounts(l.sites, origin).length > 0;
  const tabId = sender.tab.id;

  if (PRIVATE_RPC.test(method)) {
    if (method !== 'oys_sendPrivateTransaction') return rpcError(4200, 'A site cannot read the private balance or the private history through OysBio Wallet: the wallet shows them to you only.');
    if (!connected) return E.unauthorized();
    let req;
    try {
      req = pagePrivateSend(params[0]);
    } catch (e) {
      return E.params(e.message);
    }
    if (address && req.from && req.from !== address.toLowerCase()) return E.unauthorized();
    if (n.key !== 'testnet') return rpcError(4901, 'This method is for the OysBio Testnet. Switch the wallet to it first (wallet_switchEthereumChain).');
    if (address && req.recipients.some(([a]) => same(a, address))) return E.params('That is your own address.');
    if (await privateEnded()) return rpcError(4200, PRIVATE_ENDED);
    return ask('private', origin, tabId, msg.id, { recipients: req.recipients, network: n.key, who: req.from || (address ? address.toLowerCase() : null) }, sender.documentId);
  }

  switch (method) {
    case 'eth_chainId':
      return { result: chainHex(n) };
    case 'net_version':
      return { result: String(n.id) };
    case 'eth_accounts':
      return { result: connected && address ? [address] : [] };
    case 'eth_requestAccounts':
      if (connected && address) return { result: [address] };
      return ask('connect', origin, tabId, msg.id, {}, sender.documentId);
    case 'wallet_requestPermissions':
      return ask('connect', origin, tabId, msg.id, { permissions: true }, sender.documentId);
    case 'wallet_getPermissions':
      return { result: connected ? [{ parentCapability: 'eth_accounts' }] : [] };
    case 'wallet_revokePermissions':
      await uiActions.disconnect({ origin });
      return { result: null };
    case 'wallet_switchEthereumChain':
    case 'wallet_addEthereumChain': {
      const p0 = params[0] || {};
      const target = networkById(parseInt(String(p0.chainId), 16), l.customNetworks, l.rpcOverrides);
      if (target) {
        if (target.key === n.key) return { result: null };
        // a connected site may change the network the wallet is on; any other page asks, and the user decides. No address is
        // shared by switching.
        if (!connected) return ask('switchChain', origin, tabId, msg.id, { network: target.key }, sender.documentId);
        await uiActions.setNetwork({ key: target.key });
        return { result: null };
      }
      if (method === 'wallet_switchEthereumChain') return E.chain();
      // a network the wallet does not know: shown to the user, who decides; its RPC is checked when it is added
      let add;
      try {
        add = checkCustomNetwork({
          chainId: p0.chainId, name: p0.chainName, rpc: Array.isArray(p0.rpcUrls) ? p0.rpcUrls[0] : '',
          symbol: p0.nativeCurrency && p0.nativeCurrency.symbol, explorer: Array.isArray(p0.blockExplorerUrls) ? p0.blockExplorerUrls[0] || '' : '',
        }, { fromSite: true });
        if (p0.nativeCurrency && Number(p0.nativeCurrency.decimals) !== 18) throw new Error('Only networks whose coin has 18 decimals can be added.');
      } catch (e) {
        return E.params(e.message);
      }
      return ask('addChain', origin, tabId, msg.id, { network: add }, sender.documentId);
    }
    case 'wallet_watchAsset': {
      if (!connected) return E.unauthorized();
      const w = params[0] && params[0].type ? params[0] : msg.params;
      if (!w || w.type !== 'ERC20' || !w.options) return E.unsupported('assets other than ERC-20 tokens');
      try {
        return ask('watch', origin, tabId, msg.id, { token: await tokenInfo(n, w.options.address), network: n.key }, sender.documentId);
      } catch (e) {
        return E.params(e.message);
      }
    }
    case 'personal_sign': {
      if (!connected) return E.unauthorized();
      // Standard order is [message, address]; some sites send [address, message]. The message may be
      // hex or, as many sites send it (and MetaMask accepts), plain text.
      const [p0, p1] = params;
      const swapped = isAddress(String(p0 || '')) && !isAddress(String(p1 || ''));
      const message = swapped ? p1 : p0;
      const who = swapped ? p0 : p1;
      if (typeof message !== 'string' || !message) return E.params('personal_sign needs a message.');
      if (message.length > 200000) return E.params('The message is too long.');
      if (isHex(message) && message.length % 2) return E.params('personal_sign: the hex message has an odd number of digits.'); // it would sign a shifted text
      const data = isHex(message) ? message : stringToHex(message);
      if (data.length > 400002) return E.params('The message is too long.'); // letters of more than one byte
      if (address && isAddress(String(who || '')) && who.toLowerCase() !== address.toLowerCase()) return E.unauthorized();
      // the text that makes the key of the private history or the keys of the private balance of version 2, and the one that takes a
      // version 1 balance back (it names no account: the account in the request signs): app.oys.bio only, and only word for word
      const h = historyTextRequest(data, origin);
      if (h && h.refuse) return rpcError(4100, h.refuse);
      if (h && !h.claim && address && h.owner !== address.toLowerCase()) return E.unauthorized();
      if (h && h.claim && !isAddress(String(who || ''))) return E.params('personal_sign needs the account of this text.');
      // the text that opens OysBio Chat (its signature reads the messages and writes in the account's name): app.oys.bio and the explorers
      // only, word for word, for the account it names (0.10.0)
      const ct = chatTextRequest(data, origin);
      if (ct && ct.refuse) return rpcError(4100, ct.refuse);
      if (ct && address && ct.owner !== address.toLowerCase()) return E.unauthorized();
      // the texts of OysBio Mail (their signature opens all the account's mail, or ties a mailbox to a mail key): email.oys.bio only,
      // word for word, for the account they name (0.10.21, core/mail-guard.js)
      const mt = mailTextRequest(data, origin);
      if (mt && mt.refuse) return rpcError(4100, mt.refuse);
      if (mt && address && mt.owner !== address.toLowerCase()) return E.unauthorized();
      let text = null;
      let hidden = false;
      let raw = null; // what the bytes read as, also when they hold a control character (the sign-in check must still see it)
      try {
        const t = hexToString(data);
        raw = t;
        // direction overrides and zero-width characters can make a message read differently from what is signed: they are shown
        // as [U+202E] and the screen says so
        if (/^[\x09\x0a\x0d\x20-\x7e -￿]*$/.test(t)) ({ text, hidden } = showHidden(t));
      } catch {
        text = null;
      }
      // a sign-in text of another site (0.9.2): refused for the sites of OysBio, said in red for the others
      // an enrolled address signs nothing off chain for a site (8.9), except the fixed key texts of the chat, the private
      // balance and OysBio Mail, word for word, for itself, from the sites allowed to ask for them (core/own-keys.js, 8.12)
      if (address && !siteKeyTextOnly(h, ct, address, mt) && (await pqRefusesSoon({ address }, n))) return ask('pqRefused', origin, tabId, msg.id, { method, network: n.key, who: address.toLowerCase(), text: refusalText(origin.replace(/^https?:\/\//, '')) }, sender.documentId);
      const signIn = signInProblem(text != null ? text : raw, origin);
      if (signIn && signIn.refuse) return rpcError(4100, signIn.refuse);
      return ask('sign', origin, tabId, msg.id, { data, text, hidden, ...(signIn ? { signIn } : {}), who: h && !h.claim ? h.owner : ct && ct.owner ? ct.owner : mt && mt.owner ? mt.owner : isAddress(String(who || '')) ? who.toLowerCase() : null, ...(h ? (h.claim ? { claim: { until: h.until } } : h.shielded ? { shielded: true, chainId: h.chainId } : { history: true }) : {}) }, sender.documentId);
    }
    case 'eth_signTypedData_v4': {
      if (!connected) return E.unauthorized();
      let read;
      try {
        read = readTyped(params[1]);
      } catch (e) {
        return E.params(e.message);
      }
      const typed = read.typed;
      if (typed.domain.chainId != null && Number(typed.domain.chainId) !== n.id) return E.params(`The typed data is for chain ${Number(typed.domain.chainId)}, but the wallet is on ${n.name} (${n.id}).`);
      // the account the site asks to sign with (params[0]) must be this one
      const signer = isAddress(String(params[0] || '')) ? String(params[0]).toLowerCase() : null;
      if (address && signer && signer !== address.toLowerCase()) return E.unauthorized();
      // an enrolled address signs nothing off chain; a Safe transaction can be approved on chain instead (section 8.9).
      // The one exception is the private pool unlock of the OysBio pages, a seed that no contract checks (8.12)
      if (address && !sitePoolUnlockOnly(typed, origin) && (await pqRefusesSoon({ address }, n))) {
        const d = typedDecision(typed);
        if (d.kind !== 'safe') return ask('pqRefused', origin, tabId, msg.id, { method, network: n.key, who: address.toLowerCase(), text: refusalText(origin.replace(/^https?:\/\//, '')) }, sender.documentId);
        let fee = null;
        try {
          fee = (await feeQuote(n, { to: d.safe, data: d.data, gas: undefined }, address)).maxFee;
        } catch { /* shown as unknown; Approve on chain then stays off */ }
        return ask('pqSafe', origin, tabId, msg.id, { network: n.key, who: address.toLowerCase(), safe: d.safe, safeTxHash: d.safeTxHash, data: d.data, shown: read.shown, fee, text: fee ? safeText({ network: n, fee: parseEther(fee) }) : null }, sender.documentId);
      }
      // orders of the private book are shown in words, or refused (core/private-guard.js)
      const v = privateTyped(typed, origin);
      if (v && v.refuse) return rpcError(v.refuse.startsWith('Only ') ? 4100 : -32602, v.refuse);
      // OysBio Names: only the OysBio sites, only the built-in contract, at most a day ahead (core/names-net.js)
      const nmt = namesTyped(typed, origin);
      if (nmt && nmt.refuse) return rpcError(nmt.refuse.startsWith('Only ') ? 4100 : -32602, nmt.refuse);
      if (v && !v.anyone && address && v.from !== address.toLowerCase()) return E.unauthorized();
      const shown = v ? { kind: v.kind, recipients: v.recipients && v.recipients.map(([a, x]) => [getAddress(a), x]), count: v.count, total: v.total, fee: v.fee, action: v.action, chainId: Number(typed.domain.chainId) } : null; // the network of the order itself: a site can switch the wallet to another one while it asks
      return ask('typed', origin, tabId, msg.id, { typed, shown: read.shown, name: read.name, left: read.left, hidden: read.hidden, who: v && !v.anyone ? v.from : signer, ...(shown ? { priv: shown } : {}) }, sender.documentId);
    }
    case 'eth_sendTransaction': {
      if (!connected) return E.unauthorized();
      // a site that names the chain of its transaction must name the one the wallet is on
      const chainOfTx = params[0] && params[0].chainId != null ? Number(params[0].chainId) : null;
      if (chainOfTx != null && chainOfTx !== n.id) return E.params(`The transaction is for chain ${chainOfTx}, but the wallet is on ${n.name} (${n.id}).`);
      let what;
      try {
        // the fields are read while the wallet is locked too: the screen never meets one it cannot show
        const tx = dappTx(params[0], address || String((params[0] && params[0].from) || ''), n);
        if (tx.data && tx.data.length > MAX_CALL_DATA) throw new Error('The transaction data is too long.');
        what = describeLocal(tx);
      } catch (e) {
        return E.params(e.message);
      }
      // the request keeps the network it was made on: it is shown and sent there, or not at all the request keeps the account it
      // was made for, also when the site leaves out from
      const txWho = params[0] && isAddress(String(params[0].from || '')) ? String(params[0].from).toLowerCase() : address ? address.toLowerCase() : null;
      return ask('tx', origin, tabId, msg.id, { tx: keptTx(params[0]), network: n.key, what, who: txWho }, sender.documentId);
    }
    default:
      if (NEVER.has(method) || !READ_ONLY.test(method)) return E.unsupported(method);
      try {
        return { result: await reader(n).request({ method, params }) };
      } catch (e) {
        return rpcError(typeof e.code === 'number' ? e.code : -32603, e.shortMessage || e.message || 'RPC request failed.');
      }
  }
}

const PASSIVE = new Set(['inboxRead', 'inboxList', 'pvRead', 'peek', 'closing', 'preview', 'activityCheck']);
// the Email tab's own polling while it reads the chain is no activity either (0.10.21); opening a message is
PASSIVE.add('mailList');
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (!msg || sender.id !== chrome.runtime.id) return false;
  if (msg.type === 'oys-ui') {
    const fromPage = sender.url && sender.url.startsWith(chrome.runtime.getURL(''));
    const fn = fromPage && uiActions[msg.action];
    if (!fn) {
      respond({ error: 'Not allowed.' });
      return false;
    }
    // the lock time is checked before opening the popup counts as activity; what an open page asks by itself (the marks of what
    // was read, chain reads) is no activity, so the wallet still locks while Chat or Private stays open
    lockIfIdle()
      .then(() => (PASSIVE.has(msg.action) ? null : touch()))
      .then(() => fn(msg.args || {}))
      .then((r) => respond({ ok: true, ...r }))
      .catch((e) => respond({ error: e.shortMessage || e.message || 'Something went wrong.', ...(e instanceof SentUnsure ? { unsure: e.unsure } : {}) }));
    return true;
  }
  if (msg.type === 'oys-rpc') {
    handleRpc(msg, sender)
      .then(respond)
      .catch((e) => respond(E.internal(e.message || 'Wallet error.')));
    return true;
  }
  return false;
});

// the window is closed: what waits is rejected; what is being carried out gives its own answer when it is done
const closeAll = (which) => inLine(async () => {
  const s = await session();
  const gone = Object.entries(s.pending).filter(([id, p]) => !isWorking(id, p) && which(p, s));
  if (!gone.length) return [];
  for (const [id] of gone) delete s.pending[id];
  await S.set({ pending: s.pending });
  return gone.map(([, p]) => p);
});
chrome.windows.onRemoved.addListener(async (id) => {
  const mine = await inLine(async () => {
    if ((await session()).windowId !== id) return false;
    await S.set({ windowId: null });
    return true;
  });
  if (!mine) return;
  for (const p of await closeAll(() => true)) toRequester(p, { type: 'oys-rpc-result', id: p.reqId, ...E.rejected() });
});

// A new page in a tab (the content script says hello at every page load): requests of the page that was there before are dropped,
// so the user is never asked to approve for a page that is gone.
async function dropStale(sender) {
  if (!sender.tab || !sender.documentId) return 0;
  return (await closeAll((p) => p.tabId === sender.tab.id && p.documentId && p.documentId !== sender.documentId)).length;
}
chrome.tabs.onRemoved.addListener((tabId) => { closeAll((p) => p.tabId === tabId).catch(() => {}); });

// created once: creating it again at every service-worker start would reset its timer, and a page that wakes the
// worker more often than once a minute would keep it from ever firing
chrome.alarms.get('oys-autolock').then((a) => { if (!a) chrome.alarms.create('oys-autolock', { periodInMinutes: 1 }); });
chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name !== 'oys-autolock') return;
  const s = await session();
  // waiting site requests do not keep the wallet open (any page can make one); approving them asks for the password
  if (idleTooLong(await local(), s)) await lock();
  // what came in for the account (0.10.0): with the same alarm, so the worker wakes no more often than before
  await watch.look().catch(() => {});
  // the receipts of what the wallet sent and the network has not confirmed yet (0.10.20): the same alarm, a few at a time
  await lookActivity().catch(() => {});
  // new mail for the accounts whose Email tab was opened (0.10.21, mail-watch.js): unlocked only; one eth_call when nothing is new
  await mail.look().catch(() => {});
  // their state in OysBio Mail (0.10.22, mail-sync.js): when the sync is on, a signed query at most once a minute, and what waits to be sent
  await mailSync.sync().catch(() => {});
});

// whether the browser allows alerts of the computer (the optional permission)
async function alertsAllowed() {
  try { return !!(chrome.permissions && (await chrome.permissions.contains({ permissions: ['notifications'] }))); } catch { return false; }
}
// ---- notifications (0.10.0): the count on the wallet's icon, the list in the wallet, and, when the user turned them on and the browser
// allowed it, alerts of the computer (an optional permission: nothing is asked at install or update) ----
const watch = makeWatch({ L, S, current, local, sealWithKey, openWithKey, notify: (id, a) => { if (chrome.notifications) chrome.notifications.create(id, { type: 'basic', iconUrl: 'icons/icon-128.png', title: a.title, message: a.message, priority: 0 }, () => void chrome.runtime.lastError); } });
watch.list().then((list) => watch.show(list)).catch(() => {});
// OysBio Mail (0.10.21): always OysBio Chain, through the RPC the user set for it
const mail = makeMailWatch({ L, S, current, sealWithKey, openWithKey, activityTurn, watch, rpcUrl: async () => { const l = await local(); return (networkByKey('mainnet', l.customNetworks, l.rpcOverrides) || NETWORKS.mainnet).rpc; } });
// the state of those letters in OysBio Mail (0.10.22): email.oys.bio only, signed by the account, for the account whose Email tab was opened
const mailSync = makeMailSync({ L, S, current, sealWithKey, openWithKey, activityTurn, watch, mailRows: () => mail.list({}), clearAlert: (id) => { if (chrome.notifications) chrome.notifications.clear(id, () => void chrome.runtime.lastError); } });
// an alert opens the wallet on the screen it speaks of, where the browser allows it (Chrome 127 and later)
let hooked = false;
function hookAlerts() {
  if (hooked || !chrome.notifications) return;
  hooked = true;
  chrome.notifications.onClicked.addListener(async (id) => {
    const [chainId, kind] = id.split(':');
    const net = Number(chainId) === NETWORKS.testnet.id ? 'testnet' : 'mainnet';
    // new email: the popup opens on its Email tab (0.10.21)
    if (kind === 'mail') await S.set({ mailOpen: { at: Date.now() } });
    else await S.set({ inside: { view: kind === 'chat' ? 'chat' : 'private', net, at: Date.now() } });
    chrome.notifications.clear(id);
    if (chrome.action.openPopup) chrome.action.openPopup().catch(() => {});
  });
}
hookAlerts();
// the permission is asked only at the user's click in Settings; the popup can close while the browser asks (seen on some
// systems), so the answer itself turns the alerts on
if (chrome.permissions && chrome.permissions.onAdded) chrome.permissions.onAdded.addListener((p) => {
  hookAlerts();
  if (((p && p.permissions) || []).includes('notifications')) watch.set({ desktop: true }).catch(() => {});
});
