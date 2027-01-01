import { qrHtml } from './core/qr.js';
import { html, joinHtml, setHTML, appendHTML, replaceWithHTML, text as escText, httpUrl, imageUrl } from './core/safe-html.js';
import MARKET from './core/market-assets.json';
import { toAmount, priceKeyOf, valueOf, summarize, money, moneyChange, pct, fiatOf, ratesOld } from './core/portfolio-core.js';
import { combineAll, sendAssetChoices } from './core/all-networks.js';
import { passwordStrength } from './core/vault.js';
import { permitLines } from './core/permits.js';
import { normalizeName, isValidName, suggestionCandidates, minePow, nameDifficulty } from './core/names.js';
import { statusWords, recipientKind, expiryWords, transferWarning, isPermanentExpiry } from './core/names-net.js';
import { activityState } from './core/activity-status.js';
import { VAULT as PRIVATE_VAULT, NETWORKS as PRIVATE_NETWORKS, LIMITS as PRIVATE_LIMITS, parseRecipients, parseAmount, formatAmount, recipientProblem, amountProblem } from './core/private-tx-core.js';
import { payContractOf, PLANS, PLAN_KEYS, MAIL_STORAGE, SITE as PAY_SITE, cleanCode, refOf, productOf, coinAmount, weiText, readPayment, checkPayment, requestLink, requestTokenLink, requestAmount } from './core/pay.js';
import { makeMailUi } from './popup-mail.js';
import { showMovement } from './stage.js';

const app = document.getElementById('app');
// Is the screen taller than the window? Then its last buttons stay in view and need a ground of their own (popup.css, .pad.tall). Routes,
// tokens and lists arrive after the screen was drawn, so this is measured again whenever something in it changes.
new MutationObserver(() => requestAnimationFrame(() => { for (const p of app.querySelectorAll('.pad')) p.classList.toggle('tall', p.scrollHeight > p.clientHeight + 1); })).observe(app, { childList: true, subtree: true });
const approveMode = new URLSearchParams(location.search).has('approve');
// the whole wallet in Chrome's side panel (0.10.4): the same screens, the height of the browser; Private and Chat stay in the panel too
const inPanel = new URLSearchParams(location.search).get('in') === 'panel';
// the window of a request has a frame, so it is narrower than the popup: it takes the width it gets, as the side panel does
if (inPanel || approveMode) document.documentElement.classList.add('in-panel');
const canPanel = !inPanel && !approveMode && !!(globalThis.chrome && chrome.sidePanel && chrome.sidePanel.open);
let panelWindow = null; // known before the click: the side panel opens only within the click itself
if (canPanel) chrome.windows.getCurrent().then((w) => { panelWindow = w.id; }).catch(() => {});
const SOON = typeof __OYS_SOON__ === 'undefined' ? true : __OYS_SOON__;
// hybrid signatures (ECDSA + ML-DSA-44), 0.10.15: in every build, shown only when the background's runtime gate is open (the
// OysBio Testnet or Mainnet, the pinned genesis, the fork active); the texts come from core/pq-account.js
// a value as text (core/safe-html.js); every screen is an html`` template, which escapes what it is given as well
const esc = escText;
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const trim = (v, d = 6) => {
  const [i, f = ''] = String(v).split('.');
  const frac = f.slice(0, d).replace(/0+$/, '');
  return Number(i).toLocaleString('en-US') + (frac ? '.' + frac : '');
};
const units = (raw, decimals = 18, d = 6) => {
  const neg = String(raw).startsWith('-');
  decimals = Math.min(36, Math.max(0, Number(decimals) || 0));
  const s = String(raw).replace('-', '').padStart(decimals + 1, '0');
  const whole = decimals ? s.slice(0, -decimals) : s;
  const frac = decimals ? s.slice(-decimals) : '';
  const out = trim(`${whole}.${frac}`, d);
  return (neg ? '-' : '') + (out === '0' && BigInt(raw) !== 0n ? `<${'0.'.padEnd(d + 1, '0')}1` : out);
};
// a decimal amount as whole units of the smallest denomination (null when it does not fit the decimals)
const toUnits = (txt, d) => {
  const m = String(txt || '').trim().match(/^(\d*)(?:\.(\d*))?$/);
  if (!m || (!m[1] && !m[2]) || (m[2] || '').length > d) return null;
  return BigInt((m[1] || '0') + (m[2] || '').padEnd(d, '0'));
};
const BR_NAMES = { relay: 'Relay', across: 'Across', debridge: 'deBridge', intents: 'Intents', near: 'Intents' }; // near: transfers saved before 0.10.7
const brTime = (s) => (s == null ? '—' : s < 60 ? `~${Math.max(1, Math.round(s))} s` : s < 3600 ? `~${Math.round(s / 60)} min` : `~${Math.round(s / 3600)} h`);
const brUsd = (v) => (v == null ? '—' : v < 0.01 ? '< $0.01' : `$${v.toFixed(2)}`);
const feeText = (v) => (Number(v) > 0 && trim(v, 9) === '0' ? 'less than 0.000000001' : trim(v, 9));
const ago = (ms) => {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};
const tone = (text) => {
  let h = 0;
  for (const c of String(text)) h = (h * 31 + c.charCodeAt(0)) % 6;
  return h;
};

const PATHS = {
  send: 'M7 17 17 7M9 7h8v8',
  receive: 'M17 7 7 17M15 17H7V9',
  plus: 'M12 5v14M5 12h14',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  bolt: 'M13 3 5 14h6l-1 7 8-11h-6z',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  down: 'M6 9l6 6 6-6',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  image: 'M4 5h16v14H4zM4 16l4-4 4 4 3-3 5 5M15.5 9.5h.01',
  clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
  coins: 'M9 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10M14.5 10.2A5 5 0 1 1 10 19',
  code: 'M9 8l-4 4 4 4M15 8l4 4-4 4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 20c1.5-3.5 4.5-5 8-5s6.5 1.5 8 5',
  back: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  swap: 'M7 7h11l-3-3M17 17H6l3 3',
  bridge: 'M3 17V9M21 17V9M3 11c3 4 6 4 9 0 3 4 6 4 9 0M3 17h18',
  lock: 'M7.5 11V8a4.5 4.5 0 0 1 9 0v3M5.5 11h13v9.5h-13z',
  key: 'M8 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M12 12h9M18 12v3M21 12v2',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6',
  words: 'M4 6h16M4 12h16M4 18h10',
  wallet: 'M4 7h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4zM4 7l11-3v3M16 13.5h.01',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  more: 'M12 5.5h.01M12 12h.01M12 18.5h.01',
  close: 'M6 6l12 12M18 6 6 18',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  side: 'M4 5h16v14H4zM14 5v14M16.5 9h1.5M16.5 12h1.5',
  hash: 'M5 9h14M5 15h14M10.5 4 8.5 20M15.5 4l-2 16',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
  veil: 'M4 4l16 16M10.7 5.1A9 9 0 0 1 12 5c4.8 0 8.2 3.6 9.5 7a13 13 0 0 1-2.7 4.1M6.4 6.5A13 13 0 0 0 2.5 12c1.3 3.4 4.7 7 9.5 7 1.8 0 3.4-.5 4.7-1.2M9.9 9.9a3 3 0 0 0 4.2 4.2',
  chat: 'M4.5 5.5h15v10h-8l-4.5 3.5v-3.5H4.5zM8.5 9.5h7M8.5 12.5h4.5',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4',
  alert: 'M12 8v5M12 16.5h.01M12 3.5 2.5 20h19z',
  tune: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6M8 14.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6',
  pay: 'M3.5 7h17v11h-17zM3.5 10.5h17M7 14.5h4',
  scan: 'M4 8.5V4h4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5M7.5 12h9',
  box: 'M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8',
  mail: 'M4 6.5h16v11H4zM4.5 7l7.5 6 7.5-6',
  clip: 'M15.5 7.5 9 14a1.8 1.8 0 0 0 2.5 2.5l6.6-6.6a3.6 3.6 0 0 0-5.1-5.1L6.4 11.4a5.4 5.4 0 0 0 7.6 7.6l5-5',
  // the Email tab (0.10.22): a star, an open envelope (read), back from Trash
  star: 'M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.7-5.1-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z',
  read: 'M4 10.5 12 4.5l8 6v9H4zM4.5 11l7.5 5.5 7.5-5.5',
  restore: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
};
const ic = (n) => html`<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${PATHS[n]}"/></svg>`;
// qrHtml(text, label): the QR code with the OysBio Chain mark in its centre, in src/core/qr.js.
const media = new Map();
const mediaKey = (x) => `${st ? st.network.key : ''}:${x.token.toLowerCase()}:${x.tokenId}`;
const nftArt = (x, cls = 'nft-art') => {
  const m = media.get(mediaKey(x));
  return m && imageUrl(m.image) ? html`<span class="${cls} has-img"><img src="${esc(imageUrl(m.image))}" alt="" loading="lazy" referrerpolicy="no-referrer"></span>` : html`<span class="${cls}">${esc((x.symbol || x.name).slice(0, 4).toUpperCase())}</span>`;
};
function loadMedia(list) {
  for (const x of list.slice(0, 24)) {
    const k = mediaKey(x);
    if (media.has(k)) continue;
    media.set(k, null);
    call('nftMedia', { token: x.token, tokenId: x.tokenId, kind: x.kind }).then((m) => {
      media.set(k, m);
      if (m && (m.image || m.name)) {
        if (view.name === 'home' && tab === 'nfts') { const l = document.getElementById('list'); if (l) setHTML(l, listHtml()); }
        else if (view.name === 'nft' && view.nft && mediaKey(view.nft) === k && !busy) render();
      }
    }).catch(() => {});
  }
}

const chosen = () => (st && st.accounts && st.accounts[st.selected] ? st.accounts[st.selected].address : undefined);
// The account the person saw. A press draws the screen once more while it works (busy), with a state that may name another account by
// now: that one was never shown, so it does not count.
let seen;
const shown = () => seen || chosen();
async function call(action, args) {
  const r = await chrome.runtime.sendMessage({ type: 'oys-ui', action, args });
  // unsure: the network's answer to a send was lost (0.10.27): fail() shows a screen that offers no second send
  if (!r || r.error) throw Object.assign(new Error(r ? r.error : 'The wallet did not answer.'), r && r.unsure ? { unsure: { ...r.unsure, text: r.error } } : {});
  return r;
}

let st = null;
// popup.html?view=importJson (or startJson before a wallet exists) opens the keystore import in a browser tab, because
// a file window can close the popup
const tabView = new URLSearchParams(location.search).get('view');
// popup.html?view=payScan (Pay → Scan a QR code) is a tab as well: a popup closes when the camera prompt takes the focus
const inTab = ['importJson', 'startJson', 'payScan'].includes(tabView);
if (inTab) document.documentElement.classList.add('in-tab');
let view = { name: inTab ? tabView : 'home' };
let tab = 'tokens';
let note = null;
let busy = false;
let pf = null;
let feed = null;
let pfKey = '';
// One wallet (0.10.8): the account and its quantum vault on this network as one OYS figure (oysTotal). Display only;
// keyed like pf, so a figure of another network or account is never shown.
let tot = null;
let splitOpen = false;
// the hybrid-signature line of the home card (background pqLine), for the account and network it was read for
let pqL = null;
// OysBio Names (0.10.12): the names of this wallet's accounts on the network in use, read from the contract by the background.
// Optional: where the network has no registry (Mainnet until its address is set) nmState.on is false and nothing of names shows.
let nmState = null, nmKey = '';
const nmOn = () => !!(nmState && nmState.on && st && nmState.network === st.network.key);
const nameOf = (address) => (nmOn() && address && nmState.names[String(address).toLowerCase()]) || null;
function loadNames(force) {
  if (!st || !st.unlocked) return Promise.resolve(null);
  const key = `${st.network.key}:${st.accounts.map((a) => a.address).join(',')}`;
  if (!force && nmKey === key && nmState) return Promise.resolve(nmState);
  nmKey = key;
  return call('namesState', force ? { fresh: true } : {}).then((r) => {
    if (nmKey !== key) return nmState;
    const had = JSON.stringify(nmState && nmState.names);
    nmState = r;
    if (r.on && had !== JSON.stringify(r.names) && ['home', 'receive', 'accounts', 'send'].includes(screenNow) && !busy && !document.activeElement?.matches?.('input,textarea')) render().catch(() => {});
    return r;
  }).catch(() => nmState);
}
// a name typed on Send, looked up on the chain (kept a minute: a name can change hands)
const nameHits = new Map();
let askTimer = null;
function askName(name) {
  clearTimeout(askTimer);
  const key = `${st.network.key}:${name}`;
  askTimer = setTimeout(() => {
    call('nameResolve', { name }).then((r) => ({ address: r.address }), (e) => ({ error: e.message })).then((hit) => {
      nameHits.set(key, { ...hit, at: Date.now() });
      const to = document.getElementById('to'), el = document.getElementById('to-who');
      if (to && el && recipientKind(to.value).name === name) setHTML(el, whoHtml(to.value, view.name === 'quantumSend'));
    });
  }, 300);
}
const withVault = () => (tot && st.network.oysbio && tot.key === pfKey && tot.network === st.network.key && tot.hasVault && tot.total != null ? tot : null);
// the coin balance the home card shows: the total with the vault, else the account
const coinShown = () => { const t = withVault(); return t ? t.total : pf ? pf.balance : null; };
const coinPic = (vault) => html`<span class="mini-coin${vault ? ' locked' : ''}"><img src="icons/coin.svg" alt="">${vault ? ic('lock') : ''}</span>`;
function splitHtml() {
  const t = withVault();
  if (!t) return '';
  if (t.unavailable) return html`<div class="split" id="split">${coinPic(false)}<span>${esc(st.network.symbol)} in the account</span><span class="muted">· vault balance unavailable</span></div>`;
  if (!splitOpen) return '';
  return html`<div class="split" id="split">${coinPic(false)}<span>Account ${esc(units(t.account, 18, 4))}</span><span class="muted">·</span><button class="split-q" data-act="go" data-view="quantum" type="button" title="Open the quantum vault">${coinPic(true)}<span>Quantum vault ${esc(units(t.vault, 18, 4))}${t.trial ? html` <span class="muted">(Trial)</span>` : ''}</span></button></div>`;
}
let px = null; // market prices (GET /api/prices of the OysBio explorer), for the value of balances (0.7.0)
// "All networks" (0.10.7): the home page lists every network at once. Display only: the wallet keeps a real network for
// sites, Send and the rest; pfAll is held in memory only, like pf.
let pfAll = null;
let pfAllKey = '';
let screenNow = '';
let pickSheet = null; // { then: 'send' | 'receive' | 'swap' } while the all view asks which network ('bridge' still works: Bridge is the second half of Swap)
const allNow = () => !!(st && st.unlocked && st.allView) && screenNow === 'home';

// Money (0.7.0): the price of the coin and of a token on the network in use, from market-assets.json (the same list
// as the app's Portfolio page). OYS on Mainnet and its wrapped token are priced once an OysBio DeFi pool gives OYS a
// price; Testnet coins and unknown tokens have none.
function priceKey(token) {
  const n = st.network;
  if (n.testnet) return null;
  if (n.oysbio) return !token || (n.dex && same(token, n.dex.woys)) ? 'oys' : null;
  return priceKeyOf(MARKET, n.key, token || null);
}
const fiatNow = () => fiatOf(MARKET, st.fiat);
const moveTone = (x) => (x == null ? '' : x > 0 ? ' up' : x < 0 ? ' down' : '');
// the value of a balance and its 24-hour move, as one small line under the amount ('' without a price)
function valueLine(raw, decimals, token) {
  const v = px ? valueOf(toAmount(raw, decimals), priceKey(token), px, st.fiat) : null;
  if (!v) return '';
  return html`<span class="val">${esc(money(v.value, fiatNow()))}${v.change24h != null ? html` <span class="chg${moveTone(v.change24h)}">${esc(pct(v.change24h))}</span>` : ''}</span>`;
}
// the network's total in money under the coin balance on the home card, with its 24-hour move
function fiatTotalHtml() {
  if (!pf || !px || st.network.testnet) return '';
  const rows = [{ amount: toAmount(coinShown(), 18), price: priceKey(null) }, ...pf.tokens.map((t) => ({ amount: toAmount(t.balance, t.decimals), price: priceKey(t.address) }))];
  const s = summarize(rows, px, st.fiat);
  const priced = rows.some((r) => r.amount > 0 && valueOf(r.amount, r.price, px, st.fiat));
  if (!priced && rows.some((r) => r.amount > 0)) return html`<div class="fiat muted-band">No market price yet</div>`;
  return html`<div class="fiat" id="fiat"><span>${esc(money(s.total, fiatNow()))}</span>${s.change24h ? html`<span class="chg${moveTone(s.change24h.value)}">${esc(moneyChange(s.change24h.value, fiatNow()))} (${esc(pct(s.change24h.pct))}) today</span>` : ''}</div>`;
}

// The OYS BIO CHAIN logo (horizontal, on-dark) heads every screen; screens without the network controls also name
// the product. Welcome and unlock show the stacked logo instead (hero below).
const top = (withControls) => html`
  <header class="top">
    <div class="brand"><img class="lockup" src="icons/logo-horizontal.svg" alt="OYS BIO CHAIN">${withControls ? '' : html`<span class="product">Wallet</span>`}</div>
    ${withControls ? html`
      ${allNow() ? html`<button class="pill net-pill" data-act="net-open" type="button" aria-haspopup="dialog" aria-label="Network: all networks. Change network" title="Change network">${allIcon('mini')}<span class="nm">All networks</span>${ic('down')}</button>` : html`<button class="pill net-pill" data-act="net-open" type="button" aria-haspopup="dialog" aria-label="Network: ${esc(st.network.name)}. Change network" title="Change network">${netIcon(st.network, 'mini')}<span class="nm">${esc(st.network.oysbio && st.network.testnet ? 'Testnet' : st.network.short || st.network.name)}</span>${ic('down')}</button>`}
      ${canPanel ? html`<button class="pill icon" data-act="to-side" type="button" aria-label="Open the wallet in the side panel" title="Open in the side panel: it stays open while you use other tabs">${ic('side')}</button>` : ''}
      <button class="pill icon" data-act="lock" type="button" aria-label="Lock" title="Lock the wallet">${ic('lock')}</button>` : ''}
  </header>`;

// The network picker: a sheet like the big wallets have, in place of the browser's own drop-down list.
// Search, each network with its icon, the one in use marked, a menu per network (RPC, explorer, remove), test networks behind a
// switch, and "Add a custom network" at the foot.
// Built-in networks show their own logo, bundled in icons/chain-<key>.png (the extension loads no picture from the web: img-src
// 'self' data:); OysBio shows its coin; added networks a tone from their name.
const LOGO = new Set(['ethereum', 'base', 'arbitrum', 'optimism', 'bsc', 'robinhood']);
function netIcon(n, cls = '') {
  if (n.oysbio) return html`<span class="nic coin ${cls}${n.testnet ? ' test' : ''}" aria-hidden="true"><img src="icons/coin.svg" alt=""></span>`;
  if (LOGO.has(n.key)) return html`<span class="nic logo ${cls}" aria-hidden="true"><img src="icons/chain-${n.key}.png" alt=""></span>`;
  const t = String(n.name).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
  return html`<span class="nic c${tone(n.name)} ${cls}" aria-hidden="true">${esc(t)}</span>`;
}
const allIcon = (cls = '') => html`<span class="nic all ${cls}" aria-hidden="true">${ic('globe')}</span>`;
let netSheet = null; // { q: search text, menu: key of the network whose menu is open }
let showTest = (() => { try { return localStorage.getItem('oys_show_test') !== '0'; } catch { return true; } })();
function netRows() {
  const q = netSheet.q.trim().toLowerCase();
  const hit = (n) => !q || [n.name, n.short, n.symbol, String(n.id)].some((x) => String(x || '').toLowerCase().includes(q));
  const allOn = allNow();
  const row = (n) => {
    const on = n.key === st.network.key && !allOn;
    const open = netSheet.menu === n.key;
    // only an https explorer becomes a link (the background accepts no other; this is a second guard)
    const explorer = /^https:\/\/[^\s"'<>]+$/i.test(String(n.explorer || '')) ? n.explorer : '';
    return html`<div class="nrow${on ? ' on' : ''}${open ? ' open' : ''}">
      <button class="nrow-main" type="button" data-act="net-pick" data-key="${esc(n.key)}"${on ? html` aria-current="true"` : ''}>${netIcon(n)}<span class="grow"><b>${esc(n.name)}</b><span class="small muted">${esc(n.symbol)} · Chain ID ${esc(n.id)}${n.rpcCustom ? ' · your RPC' : ''}</span></span>${on ? html`<span class="ncheck" aria-label="In use">${ic('check')}</span>` : ''}</button>
      <button class="nmore" type="button" data-act="net-menu" data-key="${esc(n.key)}" aria-label="More for ${esc(n.name)}" aria-expanded="${open}" aria-haspopup="menu">${ic('more')}</button>
      ${open ? html`<div class="nmenu" role="menu">
        <button role="menuitem" type="button" data-act="net-edit" data-key="${esc(n.key)}">${ic('edit')}Edit RPC</button>
        ${explorer ? html`<a role="menuitem" href="${esc(httpUrl(explorer))}" target="_blank" rel="noreferrer">${ic('globe')}Open block explorer</a>` : ''}
        ${n.custom ? html`<button role="menuitem" class="danger" type="button" data-act="net-remove" data-key="${esc(n.key)}">${ic('trash')}Remove network</button>` : ''}
      </div>` : ''}
    </div>`;
  };
  const sec = (title, list) => (list.length ? html`<h3 class="nsec">${title}</h3>${list.map(row)}` : '');
  const main = st.networks.filter((n) => !n.testnet && !n.custom && hit(n));
  const custom = st.networks.filter((n) => n.custom && hit(n));
  const test = st.networks.filter((n) => n.testnet && hit(n));
  // on a test network the switch stays on: the network in use is never hidden
  const forced = !!st.network.testnet;
  const showT = showTest || forced || !!q;
  const toggle = html`<label class="ntoggle"><span class="grow"><b>Show test networks</b><span class="small muted">${forced ? 'On while the wallet is on a test network' : 'Coins on test networks have no value'}</span></span><input id="net-test" type="checkbox" role="switch" data-change="net-test"${showTest || forced ? ' checked' : ''}${forced ? ' disabled' : ''}><i aria-hidden="true"></i></label>`;
  const all = !q || 'all networks'.includes(q) ? html`<div class="nrow${allOn ? ' on' : ''}"><button class="nrow-main" type="button" data-act="net-pick" data-key="__all"${allOn ? html` aria-current="true"` : ''}>${allIcon()}<span class="grow"><b>All networks</b><span class="small muted">Every balance in one list</span></span>${allOn ? html`<span class="ncheck" aria-label="In use">${ic('check')}</span>` : ''}</button></div>` : '';
  const none = !all && !main.length && !custom.length && !test.length;
  return html`${none ? html`<p class="nnone">No network matches “${esc(netSheet.q.trim())}”. Add it as a custom network below.</p>` : ''}
    ${all}${sec('Networks', main)}${sec('Custom networks', custom)}
    ${q ? '' : toggle}
    ${showT ? sec('Test networks', test) : ''}`;
}
const netSheetHtml = () => html`<div class="sheet-wrap" id="net-sheet">
  <button class="scrim" type="button" data-act="net-close" aria-label="Close" tabindex="-1"></button>
  <section class="sheet" role="dialog" aria-modal="true" aria-labelledby="net-h">
    <div class="sheet-head"><h2 id="net-h">Select a network</h2><button class="sheet-x" type="button" data-act="net-close" aria-label="Close">${ic('close')}</button></div>
    <label class="nsearch">${ic('search')}<input id="net-q" type="search" placeholder="Search networks" autocomplete="off" spellcheck="false" aria-label="Search networks" value="${esc(netSheet.q)}"></label>
    <div class="sheet-body" id="net-list">${netRows()}</div>
    <div class="sheet-foot"><button class="btn ghost add-net" type="button" data-act="net-add">${ic('plus')}Add a custom network</button></div>
  </section>
</div>`;
const paintNets = () => { const l = document.getElementById('net-list'); if (l && netSheet) setHTML(l, netRows()); };
function openNets() {
  netSheet = { q: '', menu: null };
  appendHTML(app, netSheetHtml(), 'beforeend');
  const on = app.querySelector('#net-list .nrow.on');
  if (on) on.scrollIntoView({ block: 'nearest' });
  const i = document.getElementById('net-q');
  if (i) i.focus();
}
function closeNets() {
  netSheet = null;
  const s = document.getElementById('net-sheet');
  if (s) s.remove();
  const p = app.querySelector('.net-pill');
  if (p) p.focus();
}
// From the all view, Send, Receive, Swap and Bridge first ask which network (0.10.7): a short list, test networks only
// when they are shown.
const PICK_TITLE = { send: 'Send on', receive: 'Receive on', swap: 'Swap on', bridge: 'Bridge from' };
const pickSheetHtml = () => html`<div class="sheet-wrap" id="pick-sheet">
  <button class="scrim" type="button" data-act="pick-close" aria-label="Close" tabindex="-1"></button>
  <section class="sheet short" role="dialog" aria-modal="true" aria-labelledby="pick-h">
    <div class="sheet-head"><h2 id="pick-h">${esc(PICK_TITLE[pickSheet.then] || 'Choose a network')}</h2><button class="sheet-x" type="button" data-act="pick-close" aria-label="Close">${ic('close')}</button></div>
    <div class="sheet-body">${st.networks.filter((n) => showTest || !n.testnet).map((n) => html`<div class="nrow"><button class="nrow-main" type="button" data-act="pick-net" data-key="${esc(n.key)}">${netIcon(n)}<span class="grow"><b>${esc(n.name)}</b><span class="small muted">${esc(n.symbol)}</span></span></button></div>`)}</div>
  </section>
</div>`;
function openPick(then) {
  pickSheet = { then };
  appendHTML(app, pickSheetHtml(), 'beforeend');
  const f = app.querySelector('#pick-sheet .nrow-main');
  if (f) f.focus();
}
function closePick() {
  pickSheet = null;
  const s = document.getElementById('pick-sheet');
  if (s) s.remove();
}
// leaves the all view for one network (the real one sites see), then opens a screen there
async function leaveAll(key, then, args) {
  await call('setAllView', { on: false });
  if (key !== st.network.key) await call('setNetwork', { key });
  pf = null; feed = null; pickSheet = null; netSheet = null; tab = 'tokens';
  return go(then, args);
}
const hero = (title, rest) => html`<div class="hero"><div class="brand"><img class="lockup" src="icons/logo-horizontal.svg" alt="OYS BIO CHAIN"><span class="product">Wallet</span></div><h1>${title} <span>${rest}</span></h1></div>`;
// the size of a number by its length, so that a long balance stays on one line
const sizeOf = (text) => (text.length <= 7 ? 'l' : text.length <= 11 ? 'm' : text.length <= 14 ? 's' : 'xs');
// a whole address with its first and last characters set off: the parts a person compares
const whole = (a) => html`<i>${esc(String(a).slice(0, 6))}</i>${esc(String(a).slice(6, -4))}<i>${esc(String(a).slice(-4))}</i>`;
// An account's own mark: the two linked rings of the logo in two colours and at an angle that its address decides.
// The same address always gives the same mark, in every browser.
const RINGS = ['#f3f7ee', '#a9e9c9', '#4fc3a1', '#f0d9a3', '#8fd0e6', '#e7a98c', '#c9d98a', '#b7c4f2'];
const rings = (address, extra = '') => {
  const h = String(address).slice(2).toLowerCase();
  const n = (i) => parseInt(h.slice(i, i + 4), 16) || 0;
  const a = n(0) % RINGS.length, b = (a + 1 + (n(4) % (RINGS.length - 1))) % RINGS.length;
  const turn = (n(8) % 12) * 30;
  return html`<svg class="av rg ${extra}" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="18" fill="#0f4a43"/><g transform="rotate(${turn} 18 18)" fill="none" stroke-width="2.9"><circle cx="13.6" cy="18" r="6.6" stroke="${RINGS[a]}"/><circle cx="22.4" cy="18" r="6.6" stroke="${RINGS[b]}"/><path d="M18 13.1A6.6 6.6 0 0 1 20.2 18" stroke="${RINGS[a]}"/></g></svg>`;
};
const noteHtml = () => (note ? html`<div class="note ${note.kind}" role="${note.kind === 'bad' ? 'alert' : 'status'}">${esc(note.text)}</div>` : '');
const hostOf = (u) => { try { return new URL(u).host; } catch { return String(u || ''); } };
const backBtn = (label = 'Back') => html`<button class="btn ghost" data-act="go" data-view="home" type="button">${label}</button>`;
const head = (title, sub = '', back = 'home') => html`<div class="head"><button class="pill back" data-act="go" data-view="${back}" type="button" aria-label="Back">${ic('back')}</button><div><h1>${title}</h1>${sub ? html`<p class="muted">${sub}</p>` : ''}</div></div>`;
// Swap and Bridge are one screen with a switch at the top. Each half stays its own view (data-view="swap" | "bridge"), so every way
// into the bridge lands on its half; the half on view has no data-act, so tapping it again keeps what was typed.
const tradeHead = (on, sub) => html`<div class="head trade-head"><button class="pill back" data-act="go" data-view="home" type="button" aria-label="Back">${ic('back')}</button>
      <h1 class="sr-only">${on === 'swap' ? 'Swap' : 'Bridge'}</h1><div class="seg" role="tablist" aria-label="Swap or Bridge">${[['swap', 'Swap'], ['bridge', 'Bridge']].map(([k, l]) => html`<button class="seg-b" type="button" role="tab" aria-selected="${k === on}"${k === on ? '' : html` data-act="go" data-view="${k}"`}>${ic(k)}${l}</button>`)}</div></div>
      <p class="small muted trade-sub">${sub}</p>`;
const walletName = (a) => (a.type === 'hd' ? ((st.wallets || []).find((w) => w.id === (a.wallet || 0)) || { name: 'Wallet 1' }).name : 'Imported');
const words = (m) => html`<ol class="words">${m.split(' ').map((w) => html`<li>${esc(w)}</li>`)}</ol>`;
const avatar = (text, extra = '') => html`<span class="av c${tone(text)} ${extra}">${esc(String(text).replace(/[^A-Za-z0-9]/g, '').slice(0, 3).toUpperCase() || '?')}</span>`;
const empty = (icon, text) => html`<div class="empty"><div class="fi">${ic(icon)}</div>${text}</div>`;
const newPasswordFields = (label = 'New password (at least 8 characters)') => html`<div><label for="pw">${label}</label><input id="pw" name="password" type="password" autocomplete="new-password" required minlength="8"><div class="pw-meter" id="pw-meter" aria-live="polite"><span class="pw-bar"><i></i></span><span class="small muted pw-label"></span></div></div>
      <div><label for="pw2">Repeat the password</label><input id="pw2" name="again" type="password" autocomplete="new-password" required></div>`;
// keystore file: a file picker (read in the change handler "keyfile") or the file's text pasted
const keyfileField = (tabView) => html`<label class="file" for="kf"><input id="kf" type="file" accept=".json,application/json,text/plain" data-change="keyfile"><span class="fi">${ic('file')}</span><span class="grow"><b id="kf-name">${esc(view.fileName || 'Choose a file')}</b><span class="small muted" id="kf-info">${esc(view.fileInfo || 'Usually named UTC--…--<address>')}</span></span></label>
      <div class="file-alt"><details class="paste"><summary class="small">Or paste the text of the file</summary><textarea id="kt" name="json" autocomplete="off" spellcheck="false" placeholder="{&quot;version&quot;:3,&quot;crypto&quot;:…}"></textarea></details>${inTab ? '' : html`<a class="small" href="popup.html?view=${tabView}" target="_blank" rel="noopener" title="Use this if the popup closes when you pick the file">Open in a tab</a>`}</div>`;

// prices that may be old say so, with the time they were read
function pxNote() {
  if (!px) return '';
  const when = px.stale && px.readAt ? `, read ${new Date(px.readAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : '';
  // values in another currency whose exchange rates were not refreshed for an hour say so too
  const rates = !px.stale && ratesOld(px, st.fiat) ? ', exchange rates may be out of date' : '';
  return html`<span class="small muted src">Prices: ${esc(px.source || 'market')}${px.stale ? html`, may be out of date${esc(when)}` : ''}${rates}</span>`;
}
function tokensHtml() {
  if (!pf) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
  // the coin of the network carries the network's own icon (as in the network picker)
  const native = html`<button class="item as-btn" data-act="send-asset" data-asset="" type="button">${st.network.oysbio ? html`<img class="av coin" src="icons/coin.svg" alt="">` : netIcon(st.network)}<span class="grow"><span>${esc(st.network.symbol)}</span><span class="small muted">${withVault() && withVault().vault && withVault().vault !== '0' ? html`In the account · +${esc(units(withVault().vault, 18, 4))} in vault` : esc(st.network.name)}</span></span><span class="amount">${esc(units(pf.balance))}${valueLine(pf.balance, 18, null)}</span></button>`;
  // A token's own picture (on-chain contractURI, as the explorer reports it) when it has one, else its letters.
  const rows = joinHtml(pf.tokens.map((t) => html`<button class="item as-btn" data-act="send-asset" data-asset="${esc(t.address)}" type="button">${imageUrl(t.logo) ? html`<img class="av coin" src="${esc(imageUrl(t.logo))}" alt="">` : avatar(t.symbol)}<span class="grow"><span>${esc(t.symbol)}</span><span class="small muted">${esc(t.name)}</span></span><span class="amount">${esc(units(t.balance, t.decimals))}${valueLine(t.balance, t.decimals, t.address)}</span></button>`), '');
  return html`${native}${rows}<div class="list-foot">${pf.explorerOk ? '' : html`<span class="small muted">The explorer is not reachable: showing saved tokens only. </span>`}<button class="link" data-act="go" data-view="addToken" type="button">+ Add a token</button>${px && !st.network.testnet ? pxNote() : ''}</div>`;
}
function nftsHtml() {
  if (!pf) return html`<div class="skeleton tall"></div>`;
  if (!pf.nfts.length) return empty('image', 'NFTs you receive on this network appear here.');
  loadMedia(pf.nfts);
  return html`<div class="grid">${pf.nfts.map((x, i) => html`<button class="nft c${tone(x.token)}" data-act="nft" data-index="${i}" type="button">${nftArt(x)}<span class="nft-meta"><b>${esc((media.get(mediaKey(x)) || {}).name || x.name)}</b><span>#${esc(x.tokenId.length > 10 ? x.tokenId.slice(0, 8) + '…' : x.tokenId)}${x.kind === 'ERC-1155' && x.amount !== '1' ? html` · ×${esc(x.amount)}` : ''}</span></span></button>`)}</div>`;
}
// the wallet's own entries, where no explorer list is read: what the receipt of its network said (0.10.20, core/activity-status.js);
// entries of older versions, without a status, read as before
const STATE_TAG = {
  pending: ['', 'Pending', 'Sent to the network, not in a block yet.'],
  failed: [' bad', 'Failed', 'In a block, but it failed: only the network fee was paid.'],
  unconfirmed: ['', 'Not confirmed', 'No receipt within an hour: the network may have dropped it. Look before you send it again.'],
};
function localRow(t) {
  const s = activityState(t);
  const tag = s === 'pending' && t.unsure ? ['', 'Pending', 'The network did not answer when it was sent. It may be on its way: look before you send it again.'] : STATE_TAG[s];
  return html`<a class="item" ${st.network.explorer ? html`href="${esc(httpUrl(`${st.network.explorer}/tx/${t.hash}`))}" target="_blank" rel="noreferrer"` : ''}><span class="fi${s === 'failed' ? ' failed' : ''}">${ic('send')}</span><span class="grow"><span>${t.data ? 'Contract call' : 'Sent'}${tag ? html` <span class="tag st${tag[0]}" title="${tag[2]}">${tag[1]}</span>` : ''}</span><span class="small muted">${t.to ? html`to ${esc(short(t.to))}` : ''} · ${esc(ago(t.at))}</span></span><span class="amount${s === 'failed' ? ' muted' : ''}">-${esc(units(t.value))}</span></a>`;
}
// On OysBio Chain the list is the explorer's. What this account sent and no block holds yet stands above it (0.10.27): an hour as
// pending, then a day as not confirmed.
const waitingRows = (rows, me) => (st.activity || []).filter((t) => same(t.from, me) && ['pending', 'unconfirmed'].includes(activityState(t)) && Date.now() - Number(t.at) < 86400000 && !rows.some((r) => same(r.hash, t.hash)));
function activityHtml() {
  const me = st.accounts[st.selected].address;
  if (feed === null) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
  const rows = feed.rows;
  if (!rows) {
    if (!st.activity.length) return empty('clock', feed.local ? html`What you send from this wallet on ${esc(st.network.name)} appears here.` : 'The explorer is not reachable right now.');
    return joinHtml(st.activity.map(localRow), '');
  }
  const waiting = waitingRows(rows, me);
  if (!rows.length && !waiting.length) return empty('clock', 'Your transactions appear here.');
  return joinHtml(waiting.map(localRow).concat(rows.map((t) => {
    const out = same(t.from, me);
    const other = out ? t.to : t.from;
    let title, amount;
    if (t.kind === 'token') {
      title = t.nft ? `${out ? 'Sent' : 'Received'} NFT` : out ? html`Sent ${esc(t.symbol)}` : html`Received ${esc(t.symbol)}`;
      amount = t.nft ? html`#${esc(String(t.tokenId).slice(0, 8))}` : html`${out ? '-' : '+'}${esc(units(t.value, t.decimals))} ${esc(t.symbol)}`;
    } else {
      title = t.created ? 'Contract created' : t.method ? esc(t.method) : out ? 'Sent' : 'Received';
      amount = BigInt(t.value) === 0n ? '' : html`${out ? '-' : '+'}${esc(units(t.value))} ${esc(st.network.symbol)}`;
    }
    return html`<a class="item" href="${esc(httpUrl(`${st.network.explorer}/tx/${t.hash}`))}" target="_blank" rel="noreferrer"><span class="fi ${t.ok ? (out ? '' : 'in') : 'failed'}">${ic(t.kind === 'tx' && t.method ? 'code' : out ? 'send' : 'receive')}</span><span class="grow"><span>${title}${t.ok ? '' : ' · failed'}</span><span class="small muted">${other ? html`${out ? 'to ' : 'from '}${esc(short(other))} · ` : ''}${esc(ago(t.at))}</span></span><span class="amount ${out ? '' : 'plus'}">${amount}</span></a>`;
  })), '');
}
const listHtml = () => (allNow() ? allListHtml() : tab === 'nfts' && st.network.oysbio ? nftsHtml() : tab === 'chat' && st.network.oysbio ? chatTabHtml() : tab === 'mail' && mailUi.tabbed() ? mailUi.homeHtml() : tab === 'activity' ? activityHtml() : tokensHtml());

// ---- All networks (0.10.7): one list of every balance above zero, each row with its network's badge ----
const allCombined = () => (pfAll ? combineAll(pfAll.parts, { market: MARKET, prices: px, fiat: st.fiat }) : null);
function allListHtml() {
  if (tab !== 'tokens') return empty('clock', 'Pick a network to see activity.');
  const c = allCombined();
  if (!c) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
  const netBy = new Map(st.networks.map((n) => [n.key, n]));
  const rows = joinHtml(c.rows.map((r) => {
    const n = netBy.get(r.net);
    if (!n) return '';
    const pic = r.asset ? html`<span class="av-wrap">${imageUrl(r.logo) ? html`<img class="av coin" src="${esc(imageUrl(r.logo))}" alt="">` : avatar(r.symbol)}${netIcon(n, 'badge')}</span>` : n.oysbio ? html`<span class="av-wrap"><img class="av coin" src="icons/coin.svg" alt="">${n.testnet ? netIcon(n, 'badge') : ''}</span>` : netIcon(n);
    const val = r.value != null ? html`<span class="val">${esc(money(r.value, fiatNow()))}${r.change24h != null ? html` <span class="chg${moveTone(r.change24h)}">${esc(pct(r.change24h))}</span>` : ''}</span>` : '';
    return html`<button class="item as-btn" data-act="all-row" data-net="${esc(r.net)}" data-asset="${esc(r.asset)}" type="button">${pic}<span class="grow"><span>${esc(r.symbol)}</span><span class="small muted">${esc(n.short || n.name)}${r.vault ? ' · with vault' : r.vaultUnavailable ? ' · vault balance unavailable' : ''}</span></span><span class="amount">${esc(units(r.balance, r.decimals))}${val}</span></button>`;
  }), '');
  const missed = c.failed ? html`<span class="small muted">${c.failed} network${c.failed === 1 ? '' : 's'} did not answer</span>` : '';
  if (!rows) return html`${empty('coins', 'No balance on any network.')}${missed ? html`<div class="list-foot">${missed}</div>` : ''}`;
  return html`${rows}<div class="list-foot">${missed}${pxNote()}</div>`;
}
// the total of every network in money on the home card
function allTotalHtml() {
  const c = allCombined();
  if (!c || !px) return '';
  if (!c.priced) return c.rows.length ? html`<div class="fiat muted-band">No market price yet</div>` : '';
  return c.change24h ? html`<div class="fiat" id="fiat"><span class="chg${moveTone(c.change24h.value)}">${esc(moneyChange(c.change24h.value, fiatNow()))} (${esc(pct(c.change24h.pct))}) today</span></div>` : '';
}
const allBalance = () => { const c = allCombined(); return c && px && c.priced ? money(c.total, fiatNow()) : c ? `${c.rows.length} asset${c.rows.length === 1 ? '' : 's'}` : '…'; };
function homeAll() {
  const a = st.accounts[st.selected];
  const bal = allBalance();
  if (tab === 'nfts' || tab === 'chat' || tab === 'mail') tab = 'tokens';
  return html`${top(true)}<div class="pad">
      <section class="wallet-card">
        <button class="acct" data-act="go" data-view="accounts" type="button" title="Accounts">${rings(a.address, 'tiny')}${(st.wallets || []).length > 1 && a.type === 'hd' ? html`<span class="acct-wallet">${esc(walletName(a))}</span>` : ''}${esc(a.name)}${ic('down')}</button>
        <div class="balance"><span id="bal" data-size="${sizeOf(bal)}">${esc(bal)}</span><small>All networks</small></div>
        <div id="fiat-slot">${allTotalHtml()}</div>
        <div class="addr-row"><button class="addr" data-act="copy" data-text="${esc(a.address)}" type="button" title="Copy address">${esc(short(a.address))}${ic('copy')}</button></div>
      </section>
      <div class="actions three">
        ${[['send', 'Send'], ['receive', 'Receive'], ['swap', 'Swap']].map(([k, l]) => html`<button class="action" data-act="all-go" data-then="${k}" type="button" aria-haspopup="dialog"><span class="fi">${ic(k)}</span>${l}</button>`)}
      </div>
      <div id="inbox-slot">${inboxBandHtml()}</div>
      ${noteHtml()}
      <section class="holdings">
      <div class="tabs" role="tablist">
        ${[['tokens', 'Tokens'], ['activity', 'Activity']].map(([k, l]) => html`<button role="tab" aria-selected="${tab === k}" data-act="tab" data-tab="${k}" type="button">${l}</button>`)}
      </div>
      <div class="card list" id="list">${listHtml()}</div>
      </section>
      <nav class="foot"><button class="link" data-act="go" data-view="accounts" type="button">${ic('user')}Accounts</button><button class="link" data-act="go" data-view="settings" type="button">${ic('tune')}Settings</button></nav>
    </div>`;
}

function assetOptions(selected) {
  // a token picked in the all view keeps its label (read there) until this network's balances arrive
  const part = pfAll && (pfAll.parts || []).find((p) => p.net && p.net.key === st.network.key);
  const known = (part && part.pf && part.pf.tokens) || [];
  return joinHtml(sendAssetChoices({ symbol: st.network.symbol, coinBalance: pf ? pf.balance : null, tokens: pf ? pf.tokens : null, selected, known })
    .map((o) => html`<option value="${esc(o.value)}"${o.selected ? ' selected' : ''}>${esc(o.label)}${o.balance != null ? html` · ${esc(units(o.balance, o.decimals))}` : ''}</option>`), '');
}

// ---- Send (0.9.0): what an amount is worth, and who an address is ----
const plainNumber = (v) => { const s = String(v || '').trim(); return /^\d*\.?\d*$/.test(s) && /\d/.test(s) ? Number(s) : 0; };
function amountWorth(amount, token) {
  const n = plainNumber(amount);
  const v = px && n > 0 ? valueOf(n, priceKey(token || null), px, st.fiat) : null;
  return v ? html`<span class="val">about ${esc(money(v.value, fiatNow()))}</span>` : '';
}
// Only payments made by this wallet count as "sent before" and are offered again: the explorer's list is not asked,
// because anybody can put a look-alike address into it (address poisoning).
const sentBefore = (to) => (st.activity || []).find((t) => t.to && !t.data && t.status !== 'failed' && same(t.to, to));
function whoHtml(to, vault = false) {
  const v = String(to || '').trim();
  if (!v) return '';
  const rk = /^0x/i.test(v) ? { kind: 'none' } : recipientKind(v);
  if (rk.kind === 'name' && nmOn()) return whoNameHtml(rk.name, vault);
  if (!/^0x[0-9a-fA-F]{40}$/.test(v)) return nmOn() && !/^0x/i.test(v) ? (v.length < 5 ? '' : html`<p class="s-who bad">${ic('alert')}Not an address (0x…) or a wallet name (5 to 10 letters or digits).</p>`) : v.length < 42 && /^(0(x[0-9a-fA-F]*)?)?$/.test(v) ? '' : html`<p class="s-who bad">${ic('alert')}Not an address: 0x and 40 characters.</p>`;
  if (!vault && same(v, st.accounts[st.selected].address)) return html`<p class="s-who bad">${ic('alert')}This is the account you are sending from.</p>`;
  const own = st.accounts.find((x) => same(x.address, v));
  if (own) return html`<p class="s-who good">${ic('check')}${esc(own.name)}, your own account</p>`;
  const last = sentBefore(v);
  return last ? html`<p class="s-who good">${ic('check')}Paid from this wallet, ${esc(ago(last.at))}</p>` : html`<p class="s-who">First payment to this address from this wallet.</p>`;
}
// a name on Send: the address the chain gives for it, always shown, with "name verified on chain"; known names carry a check mark
function whoNameHtml(name, vault = false) {
  const hit = nameHits.get(`${st.network.key}:${name}`);
  if (!hit || Date.now() - hit.at > 60_000) { askName(name); return html`<p class="s-who">Looking up ${esc(name)} on the chain…</p>`; }
  if (hit.error) return html`<p class="s-who bad">${ic('alert')}${esc(hit.error)}</p>`;
  if (!vault && same(hit.address, st.accounts[st.selected].address)) return html`<p class="s-who bad">${ic('alert')}${esc(name)} is the account you are sending from.</p>`;
  const own = st.accounts.find((x) => same(x.address, hit.address));
  const last = sentBefore(hit.address);
  return html`<p class="s-who good nm-ok">${ic('check')}<b>${esc(name)}</b><span class="mono">${esc(short(hit.address))}</span><span>name verified on chain</span></p>${own ? html`<p class="s-who good">${ic('check')}${esc(own.name)}, your own account</p>` : last ? html`<p class="s-who good">${ic('check')}Known: paid from this wallet, ${esc(ago(last.at))}</p>` : html`<p class="s-who warn">First time sending to ${esc(name)}. Check the address above.</p>`}`;
}
// the other accounts of this wallet, and the addresses it paid last
function picksHtml() {
  const me = st.accounts[st.selected].address;
  const own = st.accounts.filter((a) => !same(a.address, me)).slice(0, 6);
  const seen = [];
  for (const t of st.activity || []) if (t.to && !t.data && !same(t.to, me) && !st.accounts.some((a) => same(a.address, t.to)) && !seen.some((x) => same(x, t.to)) && seen.length < 3) seen.push(t.to);
  if (!own.length && !seen.length) return '';
  return html`<div class="s-pick" role="group" aria-label="Addresses you know">${own.map((a) => html`<button data-act="send-to" data-to="${esc(a.address)}" type="button" title="${esc(a.address)}">${rings(a.address, 'tiny')}${esc(nameOf(a.address) ? nameOf(a.address).name : a.name)}</button>`)}${seen.map((a) => html`<button data-act="send-to" data-to="${esc(a)}" type="button" title="${esc(a)}">${rings(a, 'tiny')}<span class="mono">${esc(short(a))}</span></button>`)}</div>`;
}
// what is typed on Send, kept when the screen is drawn again
function sendKeep(extra = {}) {
  const f = app.querySelector('form[data-form="send"]');
  if (!f) return;
  const v = Object.fromEntries(new FormData(f).entries());
  view = { ...view, to: v.to, amount: v.amount, asset: v.asset || '', ...extra };
}
// a copied address says so on its own button, for two seconds; nothing else on the screen moves
const marks = new WeakMap();
function copied(b) {
  const old = marks.get(b);
  if (old) clearTimeout(old.timer);
  const nodes = old ? old.nodes : [...b.childNodes];
  b.classList.add('done');
  setHTML(b, b.classList.contains('btn') ? esc(b.dataset.done || 'Address copied') : html`${ic('check')}${esc(b.dataset.done || 'Copied')}`);
  marks.set(b, { nodes, timer: setTimeout(() => { marks.delete(b); b.classList.remove('done'); b.replaceChildren(...nodes); }, 2000) });
}

// ---- Private, Chat and what came in (0.10.0) ----
// Private and Chat open in this window: the popup turns into their page (app.html) and Back there comes here again. Closed and opened again
// within ten minutes, the wallet opens on that page (the end of this file).
function inside(view, net, to = '') {
  const v = view === 'chat' ? 'chat' : 'private', n = net === 'testnet' ? 'testnet' : 'mainnet', who = v === 'chat' && /^0x[0-9a-f]{40}$/.test(to) ? `&to=${to}` : '';
  chrome.storage.session.set({ [inPanel ? 'insidePanel' : 'inside']: { view: v, net: n, at: Date.now() } }).catch(() => {}); // one marker per mode
  location.assign(`app.html?view=${v}&net=${n}&in=${inPanel ? 'panel' : 'popup'}${who}`); // a message opens its conversation
}
// what came in for the account (watch.js in the background): the list, and whether the wallet looks at all
let inbox = null;
const unreadOf = (kinds) => (inbox ? inbox.list.filter((i) => !i.read && kinds.includes(i.kind)).length : 0);
const CHAT_KINDS = ['public', 'private'], MONEY_KINDS = ['transfer', 'waiting'];
// the count of private transfers that came in, on the Private button of the home
const dotHtml = () => { const n = unreadOf(MONEY_KINDS); return n ? html`<span class="adot" aria-label="${n} new">${n > 9 ? '9+' : n}</span>` : ''; };
// the buttons of the home, one row: Send, Receive, Pay, Swap (+ Private on OysBio networks). The row takes 3 to 6 buttons and sizes
// itself by their count (popup.css .actions.three/.five/.six), so one more entry (Email) fits without another layout.
function homeActions() {
  const acts = [
    { act: 'send-asset', attrs: html`data-asset=""`, icon: 'send', label: 'Send' },
    { act: 'go', attrs: html`data-view="receive"`, icon: 'receive', label: 'Receive' },
    { act: 'go', attrs: html`data-view="pay"`, icon: 'pay', label: 'Pay', title: 'Scan a QR code, names, mail storage, oysbio.com' },
    { act: 'go', attrs: html`data-view="swap"`, icon: 'swap', label: 'Swap', title: 'Swap and Bridge' },
  ];
  if (st.network.oysbio) acts.push({ act: 'private-page', attrs: '', icon: 'veil', label: 'Private', extra: dotHtml() });
  return acts;
}
function homeActionsHtml() {
  const acts = homeActions().slice(0, 6);
  const size = { 3: ' three', 5: ' five', 6: ' six' }[acts.length] || '';
  return html`<div class="actions${size}" data-count="${acts.length}">${acts.map((x) => html`
        <button class="action" data-act="${x.act}" ${x.attrs} type="button"${x.title ? html` title="${esc(x.title)}"` : ''}><span class="fi">${ic(x.icon)}</span>${esc(x.label)}${x.extra || ''}</button>`)}
      </div>`;
}
const NET_KEY = { 69797: 'mainnet', 69798: 'testnet' };
const NET_WORD = { 69797: 'OysBio Chain', 69798: 'Testnet' };
// the band under the buttons: private transfers; messages only where the home has no Chat tab to count them (other networks and
// All networks, where the toolbar badge still counts them: without this the badge had nothing to point at in the popup)
function inboxBandHtml() {
  const tabbed = !allNow() && !!(st && st.network && st.network.oysbio);
  const money = unreadOf(MONEY_KINDS), chats = tabbed ? 0 : unreadOf(CHAT_KINDS), mails = mailUi.tabbed() ? 0 : unreadOf(['mail']); // email: counted on its tab on OysBio Chain
  if (!money && !chats && !mails) return '';
  const words = [chats ? `${chats} new message${chats > 1 ? 's' : ''}` : '', mails ? `${mails} new email${mails > 1 ? 's' : ''}` : '', money ? `${money} private transfer${money > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
  return html`<button class="inbox-band" data-act="go" data-view="inbox" type="button" data-test="inbox-band"><span class="fi">${ic('bell')}</span><span class="grow">${esc(words)}</span><span class="small">View</span>${ic('next')}</button>`;
}
// Chat (0.10.18): a tab of the home list on OysBio networks, after NFTs. It lists the messages that came in while Chat was closed (watch.js),
// one row per writer, newest first; a row opens Chat at that conversation. Nothing is opened here: a private message shows no text.
const chatUnread = () => unreadOf(CHAT_KINDS);
const chatTabLabel = () => { const n = chatUnread(); return n ? `Chat, ${n} new` : 'Chat'; };
const chatCountHtml = () => { const n = chatUnread(); return n ? html` <span class="count new">${n > 99 ? '99+' : n}</span>` : ''; };
function chatTabHtml() {
  const foot = html`<div class="list-foot"><button class="link" data-act="chat-page" type="button" data-test="chat-open">Open Chat</button></div>`;
  if (!inbox) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
  if (!inbox.settings.watch) return html`<p class="chat-none">Notifications are off in Settings.</p>${foot}`;
  const by = new Map();
  for (const i of inbox.list) {
    if (!CHAT_KINDS.includes(i.kind)) continue;
    const from = /^0x[0-9a-f]{40}$/.test(i.from || '') ? i.from : '', k = `${i.chainId}:${from || i.id}`, c = by.get(k);
    if (c) c.unread += i.read ? 0 : 1;
    else by.set(k, { i, from, unread: i.read ? 0 : 1 }); // the list is newest first: the first of a writer is the last word
  }
  if (!by.size) return html`<p class="chat-none">No new messages</p>${foot}`;
  return html`${[...by.values()].slice(0, 6).map(({ i, from, unread }) => {
    const here = NET_KEY[i.chainId] === st.network.key, nm = here && from ? nameOf(from) : null;
    const own = from ? st.accounts.find((a) => a.address.toLowerCase() === from) : null;
    const who = nm ? html`<b class="oname">${esc(nm.name)}</b>` : own ? esc(own.name) : from ? esc(short(from)) : 'Unknown writer';
    const what = i.kind === 'private' ? html`${ic('lock')}Private message` : i.preview ? esc(`“${i.preview}”`) : 'Public message';
    return html`<button class="item as-btn chat-row${unread ? ' new' : ''}" data-act="inbox-open" data-to="chat" data-from="${from}" data-net="${NET_KEY[i.chainId] || 'mainnet'}" type="button" data-test="chat-row">${from ? rings(from) : avatar('?')}<span class="grow"><span>${who}</span><span class="small muted">${here ? '' : html`${esc(NET_WORD[i.chainId] || '')} · `}${what}</span></span><span class="chat-meta"><span class="small muted">${esc(ago(i.found))}</span>${unread ? html`<span class="dot" aria-label="${unread} new"></span>` : ''}</span></button>`;
  })}${foot}`;
}
function itemWords(i) {
  const who = i.from ? ` from ${short(i.from)}` : '', sym = i.chainId === 69798 ? 'tOYS' : 'OYS';
  if (i.kind === 'public') return { icon: 'chat', title: `Public message${who}`, line: i.preview ? `“${i.preview}”` : 'Anyone can read it.' };
  if (i.kind === 'private') return { icon: 'lock', title: `Private message${who}`, line: 'Locked: only you can open it.' };
  if (i.kind === 'transfer') return { icon: 'veil', title: `Private transfer: ${i.amount} ${sym}`, line: i.from ? `From ${short(i.from)}, by its private address` : 'In your private balance' };
  // email (0.10.21): never the sender or the subject, only the mailbox it came to
  if (i.kind === 'mail') return { icon: 'mail', title: 'New email', line: /^[a-z0-9]{5,10}$/.test(i.box || '') ? `For ${i.box}@oys.bio` : 'In your OysBio mailbox' };
  return { icon: 'clock', title: `Waits for you: ${i.amount} ${sym}`, line: 'Open Private to make it yours' };
}
function inboxListHtml() {
  if (!inbox) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
  if (!inbox.settings.watch) return empty('bell', 'The wallet does not look for new messages and private transfers. Turn it on under Settings, Notifications.');
  if (!inbox.list.length) return empty('bell', 'Nothing new. Messages and private transfers that come in while Chat and Private are closed show here.');
  return joinHtml(inbox.list.map((i) => {
    const w = itemWords(i), to = ['public', 'private'].includes(i.kind) ? 'chat' : 'private', from = to === 'chat' && /^0x[0-9a-f]{40}$/.test(i.from || '') ? i.from : '';
    const opens = i.kind === 'mail' ? html`data-act="go" data-view="mail"` : html`data-act="inbox-open" data-to="${to}" data-from="${from}" data-net="${NET_KEY[i.chainId] || 'mainnet'}"`; // email opens the Email screen
    return html`<button class="item inbox-item${i.read ? '' : ' new'}" ${opens} type="button" data-test="inbox-item">
      <span class="fi">${ic(w.icon)}</span><span class="grow"><b>${esc(w.title)}</b><span class="small muted">${esc(w.line)}</span><span class="small muted">${esc(NET_WORD[i.chainId] || '')} · ${esc(ago(i.found))}</span></span>${i.read ? '' : html`<span class="dot" aria-label="New"></span>`}</button>`;
  }), '');
}
async function loadInbox() {
  try {
    const was = JSON.stringify(inbox);
    inbox = await call('inboxList');
    if (JSON.stringify(inbox) === was) return;
    const slot = document.getElementById('inbox-slot');
    if (slot) setHTML(slot, inboxBandHtml());
    const pv = document.querySelector('.action[data-act="private-page"]');
    if (pv) { pv.querySelector('.adot')?.remove(); appendHTML(pv, dotHtml(), 'beforeend'); }
    const ct = document.querySelector('[data-tab="chat"]');
    if (ct) { setHTML(ct, html`Chat${chatCountHtml()}`); ct.setAttribute('aria-label', chatTabLabel()); }
    if (ct && tab === 'chat' && view.name === 'home') { const l = document.getElementById('list'); if (l) setHTML(l, listHtml()); }
    mailUi.inboxChanged();
    const list = document.getElementById('inbox-list');
    if (list) setHTML(list, inboxListHtml());
    if (['alerts', 'inbox'].includes(view.name) && !list) render().catch(() => {});
  } catch { /* the list stays as it was */ }
}
// the Email tab and its screens (0.10.21, popup-mail.js): plain text read by the background from the chain with the account's own keys
const mailUi = makeMailUi({
  call, esc, ic, rings, avatar, head, top, noteHtml, unreadOf, nameOf, loadInbox,
  go: (name, extra) => go(name, extra), render: () => render(), st: () => st, view: () => view, tab: () => tab, allNow: () => allNow(),
});

// ---- OysBio Names (0.10.12): an optional, free wallet name. The account screen offers it, renews and releases it. ----
function nameCardHtml() {
  if (!nmOn() || !st.accounts || !st.accounts[st.selected]) return '';
  const a = st.accounts[st.selected], nm = nameOf(a.address);
  if (!nm) return html`<button class="card nav-row nm-add" data-act="name-add" type="button"><span class="fi">${ic('user')}</span><span class="grow"><b>Add a wallet name</b><span class="small muted">Optional; the first one is free</span></span>${ic('next')}</button>`;
  return html`<section class="card nm-card" aria-label="Wallet name of ${esc(a.name)}"><span class="grow"><b class="oname nm-big">${esc(nm.name)}</b><span class="small muted">${esc(expiryWords(nm.expiry))}</span></span>
    <span class="nm-acts"><button class="btn ghost" data-act="names" type="button"${busy ? ' disabled' : ''}>Manage names</button></span></section>`;
}
// 1.4.0: every name the account holds. A bought name never expires (no renewal, no yearly fee); a free one renews free,
// one free renewal per account per period, from freeRenewalFrom. Set primary, transfer, release, buy another.
const coinsOf = (x, sym) => `${Number(x).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${sym}`;
const forever = (nm) => !!(nm && (nm.permanent || isPermanentExpiry(nm.expiry)));
const renewOpen = (h) => !Number(h.freeRenewalFrom) || Date.now() / 1000 >= Number(h.freeRenewalFrom);
const dayOf = (sec) => new Date(Number(sec) * 1000).toISOString().slice(0, 10);
// contract 1.6.0: Renew only for a free name this account registered (renews); a free name it received is kept forever for
// the fee, once (keep: Keep forever, makePermanent), or it runs out. Before 1.6.0 every free name renews (renews true).
function heldRowHtml(h, nm) {
  const bought = forever(nm), grace = !bought && !!nm.grace, mine = nm.renews !== false, open = !bought && mine && renewOpen(h);
  const more = bought ? 'bought once, no yearly fee' : !mine ? (nm.keep ? `received: does not renew free; keep it forever for ${coinsOf(h.fee, h.symbol)} once` : 'received: does not renew free') : open ? 'renews free' : `free renewal opens on ${dayOf(h.freeRenewalFrom)}`;
  const keep = nm.keep ? html`<button class="btn ghost" data-act="nm-keep" data-name="${esc(nm.name)}" type="button"${busy ? ' disabled' : ''} title="Keep forever: ${esc(coinsOf(h.fee, h.symbol))} once">Keep forever</button>` : '';
  return html`<div class="item nm-row"><span class="grow"><span><b class="oname">${esc(nm.name)}</b>${nm.primary ? html` <span class="nm-tag ok">Primary</span>` : ''}${grace ? html` <span class="nm-tag warn">${open ? 'Renew now' : 'Ran out'}</span>` : ''}</span><span class="small muted">${esc(expiryWords(nm.expiry))} · ${esc(more)}</span>
    <span class="nm-acts">${open ? html`<button class="btn ghost" data-act="nm-renew" data-name="${esc(nm.name)}" type="button"${busy ? ' disabled' : ''}>Renew free</button>` : ''}${keep}${nm.primary || grace ? '' : html`<button class="btn ghost" data-act="nm-primary" data-name="${esc(nm.name)}" type="button"${busy ? ' disabled' : ''}>Make primary</button>`}${grace ? '' : html`<button class="btn ghost" data-act="nm-transfer" data-name="${esc(nm.name)}" type="button"${busy ? ' disabled' : ''}>Transfer</button>`}<button class="btn ghost${view.releaseAsk === nm.name ? ' danger' : ''}" data-act="nm-release" data-name="${esc(nm.name)}" type="button"${busy ? ' disabled' : ''}>${view.releaseAsk === nm.name ? 'Release now' : 'Release'}</button></span></span></div>`;
}
// the primary name ran out (in its grace period) or is gone while the account holds a bought name: offer the bought one.
// Contract 1.5.0: a name received by transfer or bought on the market never becomes primary on its own; while the account has no
// primary name its first own name stays free, and making a received name primary ends that.
function primaryHintHtml(h) {
  const p = h.names.find((x) => x.primary);
  if (p && (forever(p) || !p.grace)) return '';
  const pick = h.names.find((x) => !x.primary && forever(x)) || h.names.find((x) => !x.primary && !x.grace);
  if (!pick) return '';
  // contract 1.4.0 (Testnet) prices by any name held: there the text says only what the contract asks now
  const why = p ? `The primary name ${p.name} ran out.`
    : h.v15 ? 'This account has no primary name in use. Received names do not become primary on their own, and while there is none the next name of this account is free.'
      : 'This account has no primary name in use.';
  const price = h.v15 ? `Once a name is primary, a further name costs ${coinsOf(h.fee, h.symbol)}.`
    : Number(h.registrationFee) > 0 ? `A further name costs ${coinsOf(h.registrationFee, h.symbol)} once.` : '';
  const what = forever(pick) ? html`<b>${esc(pick.name)}</b> was bought and never expires.` : html`<b>${esc(pick.name)}</b> is a free name: it renews free from the date shown.`;
  return html`<div class="note warn" id="nm-primary-hint">${esc(why)} ${what}${price ? html` ${esc(price)}` : ''}<div class="row"><button class="btn" data-act="nm-primary" data-name="${esc(pick.name)}" type="button"${busy ? ' disabled' : ''}>Make ${esc(pick.name)} primary</button></div></div>`;
}
// what the account will pay, shown before anything is signed (a new primary name: only the network fee)
function nameAskHtml(h) {
  const q = view.ask;
  if (!q) return '';
  // contract 1.5.0: useNonce voids every name signature of this account that is not used yet a name received by a transfer in its
  // current period is renewed by the account itself (no fee, the network fee only)
  const what = q.action === 'cancel' ? 'Cancel every name signature of this account that is not used yet (a reservation stays and can be finished again)'
    : q.action === 'permanent' ? html`Keep <b>${esc(q.name)}</b> forever: it never expires afterwards. Pay <b>${esc(coinsOf(q.price, h.symbol))} once</b> (to the fee vault)`
    : q.action === 'renew' && q.direct ? html`Renew <b>${esc(q.name)}</b> from this account (hybrid signatures), free of any fee`
    : q.action === 'release' ? html`Release <b>${esc(q.name)}</b> from this account (hybrid signatures): anyone can take it afterwards`
    : q.action === 'renew' ? html`The free relay does not renew <b>${esc(q.name)}</b>: it came to this account by a transfer in its current period. Renew it from this account, free of any fee`
      : html`Make <b>${esc(q.name)}</b> the primary name of this account`;
  return html`<div class="note warn" id="nm-ask">${what}, plus a network fee of at most ${esc(coinsOf(q.maxFee, h.symbol))}.${q.enough === false ? html` <b>Not enough coins in this account.</b>` : ''}<div class="row"><button class="btn ghost" data-act="nm-cancel" type="button">Cancel</button><button class="btn" data-act="nm-ok" type="button"${busy || q.enough === false ? ' disabled' : ''}>Confirm</button></div></div>`;
}
function nameLineHtml(p) {
  if (!p.q) return html`<p class="s-who" id="nm-line">5 to 10 letters (a-z) or digits (0-9), nothing else.</p>`;
  if (!p.status) return isValidName(normalizeName(p.q)) ? html`<p class="s-who" id="nm-line">Checking…</p>` : html`<p class="s-who warn" id="nm-line">${ic('alert')}${esc(statusWords({ status: 'invalid' }, p.q).text)}</p>`;
  const w = statusWords(p.status, p.status.name);
  return html`<p class="s-who ${w.tone}" id="nm-line">${ic(w.tone === 'good' ? 'check' : 'alert')}${esc(w.text)}</p>`;
}
const nameAltsHtml = (p) => (p.alts && p.alts.length ? html`<div class="chips nm-alts" id="nm-alts" role="group" aria-label="Free names"><span class="small muted">Free:</span>${p.alts.map((n) => html`<button class="chip" data-act="name-alt" data-name="${esc(n)}" type="button">${esc(n)}</button>`)}</div>` : html`<div id="nm-alts"></div>`);
const nameFree = (p) => !!(p && p.status && p.status.status === 'available' && p.status.name === normalizeName(p.q));
let nmSeq = 0, nmTimer = null;
function nameCheck() {
  const p = view.pick;
  if (!p) return;
  clearTimeout(nmTimer);
  p.status = null; p.alts = [];
  const q = normalizeName(p.q);
  const paint = () => {
    if (view.pick !== p) return;
    const l = document.getElementById('nm-line'), al = document.getElementById('nm-alts'), b = document.getElementById('nm-go');
    if (l) replaceWithHTML(l, nameLineHtml(p));
    if (al) replaceWithHTML(al, nameAltsHtml(p));
    if (b) b.disabled = !nameFree(p) || !!p.work;
  };
  paint();
  if (!isValidName(q)) return;
  const seq = ++nmSeq;
  nmTimer = setTimeout(async () => {
    try {
      const [one] = (await call('nameStatus', { names: [q] })).list;
      if (seq !== nmSeq) return;
      p.status = one;
      paint();
      if (one.status === 'available' || one.status === 'reserved' || one.status === 'invalid') return;
      // taken or too close to a taken one: three free names built from the wish, checked in one call
      const cands = suggestionCandidates(q).slice(0, 12);
      const got = cands.length ? (await call('nameStatus', { names: cands })).list : [];
      if (seq !== nmSeq) return;
      p.alts = got.filter((x) => x.status === 'available').slice(0, 3).map((x) => x.name);
      paint();
    } catch (e) {
      if (seq !== nmSeq) return;
      const l = document.getElementById('nm-line');
      if (l) replaceWithHTML(l, html`<p class="s-who bad" id="nm-line">${ic('alert')}${esc(e.message)}</p>`);
    }
  }, 300);
}

// the one line of hybrid signatures on the home card: nothing until the gate is open; "Protected by two keys" for an
// enrolled account (with the move of a vault that still holds coins); Enable for an account that may enrol
function pqLineHtml() {
  const q = pqL;
  if (!q || q.key !== pfKey) return '';
  if (q.view === 'hybrid') {
    return html`<div class="pq-line" id="pq-line"><span class="pq-ic">${ic('shield')}</span><b>${esc(q.label)}</b><span class="pq-d" title="${esc(q.detail)}">${esc(q.detail)}</span></div>${q.vault ? html`<button class="btn lime pq-move" data-act="go" data-view="pqMove" type="button" id="pq-move">Move vault balance into account</button>` : ''}`;
  }
  if (q.view === 'offer') {
    return html`<div class="pq-line" id="pq-line"><span class="pq-ic">${ic('shield')}</span><span class="pq-d" title="${esc(q.detail)}">${esc(q.detail)}</span><button class="btn lime pq-on" data-act="go" data-view="pqHybrid" type="button" id="pq-enable">Enable</button></div>`;
  }
  return '';
}
const pqShown = () => !!(pqL && pqL.key === pfKey && pqL.view && pqL.view !== 'hidden');
// an account with hybrid signatures takes its names from the account itself (no relay signature, section 8.11)
const pqDirect = async () => {
  const r = await call('pqLine').catch(() => null);
  return !!(r && r.view === 'hybrid' && r.network === st.network.key);
};

// a further name (1.3.0): the account itself reserves it and registers it with the fee shown on the button; never the relay
async function buyName(p, name, ns) {
  const network = st.network.key, from = shown(), price = view.paid.price;
  busy = true;
  const bits = nameDifficulty(name, ns.difficulty);
  const paintWork = (t, pct = null) => workPaint(p, t, pct);
  p.work = 'Making the proof of work…'; p.pct = 0; powStop = false;
  await render();
  try {
    const expect = 2 ** bits;
    const { powNonce } = await minePow({ name, owner: from, chainId: ns.chainId, contract: ns.contract, difficulty: bits, onProgress: (tries) => (powStop ? false : paintWork(`Making the proof of work… ${powPct(tries, expect)}%`, powPct(tries, expect))) });
    paintWork('Reserving the name… (step 1 of 2, a small network fee)');
    const qc = await call('nameTx', { action: 'commit', name, from, network });
    await call('nameTx', { action: 'commit', name, price: '0', maxFee: qc.maxFee, from, network, sign: true });
    paintWork(`Registering the name for ${coinsOf(price, view.paid.symbol)}… (step 2 of 2)`);
    const qr = await call('nameTx', { action: 'register', name, powNonce: powNonce.toString(), from, network });
    if (qr.price !== price) throw new Error(`The price is now ${qr.price} ${view.paid.symbol}. Nothing was paid.`);
    const r = await call('nameTx', { action: 'register', name, powNonce: powNonce.toString(), price, maxFee: qr.maxFee, from, network, sign: true });
    busy = false;
    await loadNames(true);
    return go('nameDone', { done: name, expiry: r.expiry, first: false });
  } catch (e) { p.work = ''; p.pct = null; busy = false; if (e.message === 'stopped') return powStopped(); throw e; }
}
// the proof of work on the name screen (0.10.15): a bar while it runs, and Stop (minePow ends at its next progress report)
let powStop = false;
const powPct = (tries, expect) => Math.min(99, Math.round((1 - Math.exp(-tries / expect)) * 100));
function workPaint(p, t, pct) {
  p.work = t; p.pct = pct;
  const w = document.getElementById('nm-work'), bar = document.getElementById('nm-bar');
  if (w) w.textContent = t;
  if (bar && pct != null) bar.value = pct;
  else if (bar) render();
}
function powStopped() { note = { kind: 'ok', text: 'Stopped. Nothing was sent.' }; return render(); }
async function openNames() {
  const held = await call('nameHeld');
  return go('names', { held, ask: null, releaseAsk: '' });
}
// a renewal needs its own proof of work, bound to the current expiry (as much as registering this name)
async function renewWork(nm) {
  const bits = nameDifficulty(nm.name, nmState.difficulty), expect = 2 ** bits;
  const paint = (t) => { note = { kind: 'ok', text: t }; const w = document.querySelector('.note'); if (w) w.textContent = t; };
  paint('Making the proof of work… keep this window open.');
  await render();
  const r = await minePow({ name: nm.name, owner: shown(), chainId: nmState.chainId, contract: nmState.contract, difficulty: bits, round: BigInt(nm.expiry), onProgress: (tries) => paint(`Making the proof of work… ${Math.min(99, Math.round((1 - Math.exp(-tries / expect)) * 100))}%`) });
  return r.powNonce.toString();
}
async function nameManage(act, name) {
  const h = view.held, network = st.network.key, from = shown();
  if (act === 'nm-ok') {
    const q = view.ask;
    if (!q) return;
    busy = true; note = { kind: 'ok', text: 'Sending…' };
    await render();
    let r;
    try { r = await call('nameTx', { action: q.action, name: q.name, powNonce: q.powNonce, price: q.price, maxFee: q.maxFee, from, network, sign: true }); } finally { busy = false; view.ask = null; }
    await loadNames(true);
    await openNames();
    note = { kind: 'ok', text: q.action === 'cancel' ? 'Unused name signatures of this account are cancelled.' : q.action === 'release' ? `${q.name} released. The account works the same.` : q.action === 'renew' ? `${q.name} renewed. ${expiryWords(r && r.expiry)}.` : q.action === 'permanent' ? `${q.name} is kept forever: it never expires.` : `${q.name} is now the primary name of this account.` };
    return render();
  }
  if (act === 'nm-sigs') {
    // only contract 1.5.0 can cancel them; the button shows only there
    if (!h || !h.v15) return;
    busy = true; note = null;
    await render();
    try { view.ask = await call('nameTx', { action: 'cancel', from, network }); } finally { busy = false; }
    return render();
  }
  const nm = h && h.names.find((x) => x.name === name);
  if (!nm) return;
  if (act === 'nm-release') {
    if (view.releaseAsk !== nm.name) { view.releaseAsk = nm.name; note = { kind: 'warn', text: `Release ${nm.name}? Anyone can take it afterwards. Tap "Release now" to confirm.` }; return render(); }
    busy = true; note = null;
    await render();
    // hybrid signatures: the account frees the name itself, after the screen shows the network fee
    if (h.direct) { try { view.ask = await call('nameTx', { action: 'release', name: nm.name, from, network }); } finally { busy = false; view.releaseAsk = ''; } return render(); }
    try { await call('nameAct', { action: 'release', name: nm.name, from, network }); } finally { busy = false; view.releaseAsk = ''; }
    await loadNames(true);
    await openNames();
    note = { kind: 'ok', text: `${nm.name} released. The account works the same.` };
    return render();
  }
  busy = true; note = null;
  await render();
  try {
    if (act === 'nm-keep') {
      // contract 1.6.0: Keep forever (makePermanent): the fee once, shown before anything is sent
      if (!nm.keep) throw new Error('This name cannot be kept forever from here.');
      view.ask = await call('nameTx', { action: 'permanent', name: nm.name, from, network });
    } else if (act === 'nm-renew') {
      // 1.6.0: only for a name this account registered (the background checks it again)
      if (nm.renews === false) throw new Error(`${nm.name} came to this account from another one, so it does not renew free.`);
      // 1.4.0: only a free name renews, always free (signed here, sent by the relay); a bought name never expires
      if (forever(nm)) throw new Error('This name was bought and never expires; it needs no renewal.');
      if (!renewOpen(h)) throw new Error(`The free renewal opens on ${dayOf(h.freeRenewalFrom)}.`);
      const powNonce = await renewWork(nm);
      // hybrid signatures: renewed from the account itself (the network fee only), after the screen shows it
      if (h.direct) { view.ask = await call('nameTx', { action: 'renew', name: nm.name, powNonce, from, network }); busy = false; note = null; return render(); }
      note = { kind: 'ok', text: 'Signing and renewing…' };
      await render();
      const r = await call('nameAct', { action: 'renew', name: nm.name, powNonce, from, network });
      // the relay refused (a name received by a transfer in its current period): the account renews it itself, after the screen
      // shows the network fee (no other coins)
      if (r.ownRenew) { view.ask = await call('nameTx', { action: 'renew', name: nm.name, powNonce, from, network }); busy = false; note = null; return render(); }
      busy = false;
      await loadNames(true);
      await openNames();
      note = { kind: 'ok', text: `${nm.name} renewed. ${expiryWords(r.done || r.expiry)}.` };
      return render();
    } else {
      const q = await call('nameTx', { action: 'primary', name: nm.name, from, network });
      view.ask = q;
    }
    note = null;
  } finally { busy = false; }
  return render();
}

// the vault's check through the network that is not finished yet starts with LOOKUP_CONTINUE of core/quantum.js; Review goes on
// with it by itself, at most Q_ROUNDS times (each round at most 150 seconds)
const Q_CONTINUE = 'Checking through the network:';
const Q_ROUNDS = 40;

// Pay: scan a QR code, OysBio Names, Mail storage, oysbio.com; and the request of Receive (core/pay.js) The scanner is a tab
// (popup.html?view=payScan): the camera through getUserMedia, which an extension page may ask for without a manifest permission
// (the browser asks the user). A frame is read by BarcodeDetector where the browser has one, else by the bundled reader
// dist/qr-decode.js (the qr package), loaded on first use: an import whose name esbuild leaves alone. A code is only text for
// readPayment, which reads payments and nothing else; nothing leaves the browser.
const QR_DECODER = new URL('./qr-decode.js', import.meta.url).href;
let qrDecode = null;
const loadDecoder = () => (qrDecode = qrDecode || import(QR_DECODER).then((m) => m.decodeQR, () => { qrDecode = null; throw new Error('The code reader did not load. Reload this tab and try again, or paste the link.'); }));
const scanner = { stream: null, timer: 0, state: 'idle', why: '', canvas: null, detector: undefined };
const SCAN_WORDS = {
  idle: 'Starting the camera…',
  starting: 'Allow the camera when the browser asks.',
  live: 'Hold the code inside the frame.',
  read: 'Code read. Checking it…',
  image: 'Reading the image…',
  denied: 'The camera is blocked for the wallet. Allow it with the camera icon in the address bar, then try again, or choose an image.',
  none: 'No camera was found. Choose an image of the code, or paste the link.',
  busy: 'Another app is using the camera. Close it and try again, or choose an image.',
  error: 'The camera did not start. Try again, or choose an image of the code.',
};
const SCAN_STOPPED = ['denied', 'none', 'busy', 'error', 'bad'];
const READ_FROM = { qr: 'a QR code', link: 'a payment link' };
let paySwitch = ''; // the network Pay itself switched to after the user agreed (payNet): that one change does not reset the screen
function scanStop() {
  clearTimeout(scanner.timer);
  scanner.timer = 0;
  if (scanner.stream) { for (const t of scanner.stream.getTracks()) t.stop(); scanner.stream = null; }
}
function scanBoxHtml() {
  const s = scanner.state, live = s === 'live' && !!scanner.stream;
  const tone = s === 'bad' || s === 'error' ? ' bad' : SCAN_STOPPED.includes(s) ? ' warn' : '';
  const icon = s === 'denied' ? 'lock' : SCAN_STOPPED.includes(s) ? 'alert' : 'scan';
  return html`<div class="scan-box${live ? ' live' : ''}${tone}">${live ? html`<video id="scan-video" muted playsinline autoplay></video>` : html`<span class="scan-ic">${ic(icon)}</span>`}<span class="scan-frame" aria-hidden="true"><i></i><i></i><i></i><i></i></span></div>
      <p class="scan-msg${tone}" role="${tone === ' bad' ? 'alert' : 'status'}">${esc(s === 'bad' ? scanner.why : SCAN_WORDS[s] || '')}</p>`;
}
const scanActsHtml = () => html`<button class="btn ghost" data-act="scan-pick" type="button">Choose an image</button>${SCAN_STOPPED.includes(scanner.state) ? html`<button class="btn" data-act="scan-again" type="button">${scanner.state === 'bad' ? 'Scan again' : 'Try again'}</button>` : ''}`;
function attachScan() {
  const v = document.getElementById('scan-video');
  if (v && scanner.stream && v.srcObject !== scanner.stream) { v.srcObject = scanner.stream; v.play().catch(() => {}); }
}
// the state of the scanner, drawn in place (the rest of the screen, and what is typed in it, stays)
function scanSet(state, why = '') {
  scanner.state = state;
  scanner.why = why;
  if (screenNow !== 'payScan') return;
  const slot = document.getElementById('scan-slot'), acts = document.getElementById('scan-acts');
  if (slot) { setHTML(slot, scanBoxHtml()); attachScan(); }
  if (acts) setHTML(acts, scanActsHtml());
}
async function scanStart() {
  if (scanner.stream || scanner.state === 'starting') return;
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return scanSet('none');
  scanSet('starting');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
  } catch (e) {
    const n = e && e.name;
    if (scanner.state !== 'starting') return;
    return scanSet(n === 'NotAllowedError' || n === 'SecurityError' ? 'denied' : n === 'NotFoundError' || n === 'OverconstrainedError' ? 'none' : n === 'NotReadableError' || n === 'AbortError' ? 'busy' : 'error');
  }
  // the screen was left while the browser asked: the camera is given back at once
  if (screenNow !== 'payScan' || scanner.state !== 'starting') { for (const t of stream.getTracks()) t.stop(); return; }
  scanner.stream = stream;
  for (const t of stream.getVideoTracks()) t.addEventListener('ended', () => { if (scanner.stream === stream) { scanStop(); scanSet('error'); } });
  scanSet('live');
  scanLoop();
}
function scanLoop() {
  clearTimeout(scanner.timer);
  scanner.timer = setTimeout(async () => {
    scanner.timer = 0;
    if (!scanner.stream || screenNow !== 'payScan' || scanner.state !== 'live') return;
    let text = null;
    try { text = await scanFrame(); } catch (e) { scanStop(); return scanSet('bad', e.message || String(e)); }
    if (text != null && scanner.stream && scanner.state === 'live') return scanFound(text, 'qr');
    if (scanner.stream && scanner.state === 'live') scanLoop();
  }, 220);
}
async function qrDetector() {
  if (scanner.detector !== undefined) return scanner.detector;
  scanner.detector = null;
  try {
    const BD = self.BarcodeDetector;
    if (BD && (await BD.getSupportedFormats()).includes('qr_code')) scanner.detector = new BD({ formats: ['qr_code'] });
  } catch { scanner.detector = null; }
  return scanner.detector;
}
// the pixels of a frame or an image (at most w × h) for the bundled reader; null when it finds no code
function decodePixels(decode, src, w, h, opts, keep) {
  const c = keep && scanner.canvas && scanner.canvas.width === w && scanner.canvas.height === h ? scanner.canvas : new OffscreenCanvas(w, h);
  if (keep) scanner.canvas = c;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(src, 0, 0, w, h);
  try { return decode(ctx.getImageData(0, 0, w, h), opts); } catch { return null; }
}
async function scanFrame() {
  const v = document.getElementById('scan-video');
  if (!v || v.readyState < 2 || !v.videoWidth) return null;
  const det = await qrDetector();
  if (det) {
    const hits = await det.detect(v).catch(() => []);
    const hit = hits.find((x) => typeof x.rawValue === 'string' && x.rawValue);
    return hit ? hit.rawValue : null;
  }
  const decode = await loadDecoder();
  const k = Math.min(1, 640 / v.videoWidth);
  return decodePixels(decode, v, Math.round(v.videoWidth * k), Math.round(v.videoHeight * k), { timeLimit: 120 }, true);
}
// Choose an image: a picture or screenshot of a code, read here (never uploaded)
async function decodeFile(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('Choose an image file (PNG, JPG or WebP) that shows the code.');
  if (file.size > 20 * 1024 * 1024) throw new Error('This image is larger than 20 MB. Choose a smaller picture of the code.');
  const decode = await loadDecoder();
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('This file could not be opened as an image. Choose a PNG, JPG or WebP picture of the code.'); }
  try {
    const k = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const text = decodePixels(decode, bmp, Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)), { effort: Infinity, timeLimit: 1500 }, false);
    if (text == null) throw new Error('No QR code was found in this image. Choose a sharper picture with the whole code in it, or paste the link.');
    return text;
  } finally { bmp.close(); }
}
// a code was read (camera, image or pasted link): checked at once; what is refused is said under the frame
async function scanFound(text, from) {
  scanStop();
  scanSet('read');
  try { await payRead(text, from); } catch (e) { if (screenNow === 'payScan') { note = null; scanSet('bad', e.message || String(e)); } else fail(e); }
}
// after each drawing: the camera runs only while the scanner is on screen
function scanHook(name) {
  if (name !== 'payScan') {
    if (scanner.stream || scanner.state !== 'idle') { scanStop(); scanner.state = 'idle'; scanner.why = ''; }
    return;
  }
  attachScan();
  if (scanner.state === 'idle') scanStart();
  else if (scanner.state === 'live' && scanner.stream && !scanner.timer) scanLoop();
}
addEventListener('pagehide', scanStop);

// the balances of the account on the network in use, read now if they are not known (tokens of a code, the vault of a coin payment)
async function pfNow() {
  const key = `${st.network.key}:${st.selected}:${st.accounts[st.selected].address}`;
  if (key !== pfKey) { pf = null; feed = null; tot = null; pqL = null; splitOpen = false; pfKey = key; }
  if (!pf) {
    const [p, t] = await Promise.all([call('portfolio'), st.network.oysbio ? call('oysTotal').catch(() => null) : Promise.resolve(null)]);
    if (key === pfKey) { pf = p; if (t) tot = { ...t, key }; }
  }
  return pf || { tokens: [] };
}
// the network where oysbio.com can be paid: the one in use first, then Mainnet; null while OysBioPay is pinned nowhere
const oysNet = () => (st.network.oysbio && payContractOf(st.network.id) ? st.network : (st.networks || []).find((n) => n.oysbio && !n.testnet && payContractOf(n.id)) || (st.networks || []).find((n) => n.oysbio && payContractOf(n.id)) || null);
const netOf = (key) => (st.networks || []).find((n) => n.key === key) || null;
const PAY_WHAT = { pay: 'This oysbio.com payment is made on', token: 'This token payment is made on' };
// a scanned code or a pasted link: read (core/pay.js), checked against the wallet, then the review it needs. Another network is
// asked first (payNet); nothing is paid before the review is approved.
async function payRead(text, from) {
  const p = readPayment(text);
  const { network } = checkPayment(p, st.networks, st.network.id);
  if (p.kind === 'name' && !network.oysbio) throw new Error('Wallet names such as yourname are on the OysBio networks. Switch to OysBio Mainnet, or use the 0x address. Nothing was read.');
  const back = view.name === 'payScan' ? 'payScan' : 'pay';
  if (network.key !== st.network.key) return go('payNet', { intent: { text, from }, target: network.key, back, what: PAY_WHAT[p.kind] || 'This payment is made on' });
  busy = true;
  let next;
  try { next = await payTarget(p, from, back); } finally { busy = false; }
  return go(...next);
}
async function payTarget(p, from, back) {
  if (st.allView) { await call('setAllView', { on: false }); st = await call('state'); }
  const base = { asset: '', amount: '', src: '', toName: '', quote: null, net: null, read: READ_FROM[from] || READ_FROM.qr };
  if (p.kind === 'address' || (p.kind === 'coin' && p.value == null)) return ['send', { ...base, to: p.to }];
  if (p.kind === 'name') {
    const r = await loadNames(true);
    if (!r || !r.on || !nmOn()) throw new Error(`Wallet names are not open on ${st.network.name} yet. Use the 0x address. Nothing was read.`);
    return ['send', { ...base, to: p.name }];
  }
  if (p.kind === 'coin') { await pfNow(); return ['send', await payQuote({ ...base, to: p.to, amount: weiText(p.value) })]; }
  if (p.kind === 'token') {
    const t = ((await pfNow()).tokens || []).find((x) => same(x.address, p.token));
    if (!t) throw new Error(`This code asks for a token the wallet does not list on ${st.network.name} (${short(p.token)}). Add it under Tokens first, then read the code again. Nothing was sent.`);
    return ['send', await payQuote({ ...base, to: p.to, asset: t.address, amount: plain(p.units, Number(t.decimals)) })];
  }
  // oysbio.com, at the pinned contract only (checkPayment): a top-up link without an amount asks for it first
  const link = { ref: p.ref, product: p.product, plan: p.plan, read: base.read };
  if (p.value == null) return ['payOys', { link, po: { plan: 'topup' }, back }];
  const amount = weiText(p.value);
  const quote = await call('quote', { to: p.contract, amount, network: st.network.key, pay: { ref: p.ref, product: p.product } });
  return ['send', { ...base, to: p.contract, amount, quote, net: st.network.key, pay: { kind: 'oysbio', plan: p.plan, code: '', ref: p.ref, product: p.product, back } }];
}
// the fee of a payment read from a code, the way Send quotes it: from the account and the quantum vault together where there is one
async function payQuote(v) {
  const tv = !v.asset && withVault() && !same(v.to, withVault().vaultAddress) ? withVault() : null;
  const quote = tv
    ? await call('quoteTotal', { from: shown(), to: v.to, amount: v.amount, network: st.network.key, mode: 'auto' })
    : await call('quote', { to: v.to, amount: v.amount, token: v.asset || undefined, network: st.network.key });
  return { ...v, src: tv ? 'auto' : '', quote, net: st.network.key };
}
// the review of an oysbio.com or mail storage payment: the Send review with what it pays for. From the account only: OysBioPay
// records the payer and the mail server checks the sender, so a vault part would pay for nobody.
function payReview() {
  const p = view.pay, q = view.quote, a = st.accounts[st.selected];
  const n = netOf(view.net) || st.network, sym = n.symbol;
  const mail = p.kind === 'mail', plan = mail ? null : PLANS[p.plan];
  const total = q ? (() => { const x = toUnits(view.amount, 18), f = toUnits(q.maxFee, 18); return x == null || f == null ? null : plain(x + f, 18); })() : null;
  const icon = n.oysbio ? html`<img class="av coin" src="icons/coin.svg" alt="">` : netIcon(n);
  const what = mail ? `${MAIL_STORAGE.mb} MB mail storage · ${MAIL_STORAGE.days} days` : plan && plan.price ? `${plan.label} plan · 1 month` : 'Balance top-up';
  const ref = mail ? '' : p.code ? html`<dt>Top-up code</dt><dd class="mono">${esc(p.code)}</dd>` : html`<dt>Reference</dt><dd class="mono">${esc(short(p.ref))}</dd>`;
  const low = q && !q.enough;
  return html`${top(true)}<form class="pad" data-form="send">
      ${head('Check and pay', html`${esc(n.name)}${view.read ? html` · read from ${esc(view.read)}` : ''}`, p.back || 'pay')}
      <section class="card rev pay-rev">
        <div class="rev-sum">${icon}<b>${esc(trim(view.amount, 18))}<small>${esc(sym)}</small></b></div>
        <div class="rev-way"><span class="rail"><i></i></span>
          <div class="stop">From <b>${esc(a.name)}</b> <span class="mono">${esc(short(a.address))}</span></div>
          <div class="stop">To <b>${mail ? 'the OysBio fee vault' : esc(PAY_SITE)}</b> <span class="nm-verified">${ic('check')}pinned in the wallet</span><span class="mono full">${whole(view.to)}</span></div></div>
        <dl class="kv"><dt>For</dt><dd>${esc(what)}</dd>${ref}${q ? html`<dt>Fee, at most</dt><dd>${esc(feeText(q.maxFee))} ${esc(sym)}</dd><dt>Total, at most</dt><dd>${total == null ? '—' : html`${esc(trim(total, 9))} ${esc(sym)}`}</dd>` : ''}</dl>
      </section>
      ${low ? html`<div class="note bad">Not enough ${esc(sym)} in this account for the amount plus the fee.${withVault() ? ' Pay uses the account only, not the quantum vault.' : ''}</div>` : ''}
      ${!mail && !p.code ? html`<div class="note warn" data-test="pay-ref-note">The reference decides which oysbio.com balance gets this payment, and the wallet cannot tell whose it is. Pay only a code that oysbio.com showed you while signed in to your own account.</div>` : ''}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="pay-edit" type="button"${busy ? ' disabled' : ''}>Edit</button><button class="btn" type="submit"${busy || low ? ' disabled' : ''}>${busy ? 'Paying…' : q ? 'Pay now' : 'Review again'}</button></div>
    </form>`;
}
// after Pay now: the state of the transaction, read every 5 s for three minutes while this screen is shown (activityCheck)
const paidWatch = new WeakSet();
async function watchPaid(want) {
  const d = want.done;
  for (let i = 0; i < 36 && view === want && d.state === 'pending'; i++) {
    await new Promise((res) => setTimeout(res, 5000));
    if (view !== want) return;
    const r = await call('activityCheck', { hash: d.hash }).catch(() => null);
    if (view !== want) return;
    if (r && (r.state === 'confirmed' || r.state === 'failed')) { d.state = r.state; if (!busy) render().catch(() => {}); return; }
  }
  if (view === want && d.state === 'pending') { d.state = 'slow'; if (!busy) render().catch(() => {}); }
}
// Receive → Amount: the coin and the tokens listed for the account on this network
function reqAssets() {
  const key = `${st.network.key}:${st.selected}:${st.accounts[st.selected].address}`;
  const toks = (pf && pfKey === key && pf.tokens) || [];
  return [{ value: '', symbol: st.network.symbol, decimals: 18 }, ...toks.filter((t) => /^0x[0-9a-fA-F]{40}$/.test(t.address)).slice(0, 30).map((t) => ({ value: t.address, symbol: String(t.symbol || '?'), decimals: Number(t.decimals) }))];
}
const reqOptions = (sel) => joinHtml(reqAssets().map((x) => html`<option value="${esc(x.value)}"${same(x.value, sel) ? ' selected' : ''}>${esc(x.symbol)}</option>`), '');

const screens = {
  welcome: () => html`<div class="pad">
    ${hero('Your OYS, tokens and NFTs.', 'The keys stay in this browser.')}
    <ul class="facts">
      <li>${ic('shield')}<div><b>Only you hold the keys</b><span>Encrypted with your password, stored in this browser only.</span></div></li>
      <li>${ic('bolt')}<div><b>Final in seconds</b><span>A new block every 3 seconds.</span></div></li>
      <li>${ic('link')}<div><b>Connect to apps</b><span>Nothing moves without your approval.</span></div></li>
    </ul>
    ${noteHtml()}
    <div class="spacer"></div>
    <button class="btn" data-act="go" data-view="create" type="button">Create a new wallet</button>
    <button class="btn ghost" data-act="go" data-view="restore" type="button">I already have a wallet</button>
    <p class="small muted center consent">To show balances and history, the wallet sends your public addresses to the OysBio Chain RPC and explorer servers. Keys and passwords never leave this browser. <a href="https://oys.bio/wallet-privacy.html" target="_blank" rel="noreferrer">Privacy policy</a></p>
  </div>`,

  create: () => html`${top(false)}<form class="pad" data-form="create">
    <div class="head"><div><h1>Set a password</h1><p class="muted">It unlocks the wallet on this computer.</p></div></div>
    <div class="card field-group">
      <div><label for="pw">Password (at least 8 characters)</label><input id="pw" name="password" type="password" autocomplete="new-password" required minlength="8"><div class="pw-meter" id="pw-meter" aria-live="polite"><span class="pw-bar"><i></i></span><span class="small muted pw-label"></span></div></div>
      <div><label for="pw2">Repeat the password</label><input id="pw2" name="again" type="password" autocomplete="new-password" required></div>
      <p class="small muted">The password cannot be recovered. If you forget it, you restore the wallet with your recovery phrase.</p>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="welcome" type="button">Back</button><button class="btn" type="submit">Create wallet</button></div>
  </form>`,

  // first run with a wallet the user already has: recovery phrase, private key or keystore file
  restore: () => html`${top(false)}<div class="pad">
    ${head('Use a wallet you have', 'Choose what you have. More can be added later.', 'welcome')}
    <div class="card nav-set">
    <button class="nav-row" data-act="go" data-view="import" type="button"><span class="fi">${ic('words')}</span><span class="grow"><b>Recovery phrase</b><span class="small muted">12 or 24 words</span></span>${ic('next')}</button>
    <button class="nav-row" data-act="go" data-view="startKey" type="button"><span class="fi">${ic('key')}</span><span class="grow"><b>Private key</b><span class="small muted">64 hexadecimal characters</span></span>${ic('next')}</button>
    <button class="nav-row" data-act="go" data-view="startJson" type="button"><span class="fi">${ic('file')}</span><span class="grow"><b>Keystore file (JSON)</b><span class="small muted">The encrypted file from geth, MyEtherWallet and others</span></span>${ic('next')}</button>
    </div>
    <p class="small muted">With a private key or a keystore file you get that one account. Keep your own copy of it: no recovery phrase covers it.</p>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,

  import: () => html`${top(false)}<form class="pad" data-form="import">
    ${head('Restore with a recovery phrase', 'Enter your 12 or 24 words, separated by spaces.', 'restore')}
    <div class="card field-group">
      <div><label for="ph">Recovery phrase</label><textarea id="ph" name="mnemonic" autocomplete="off" spellcheck="false" required></textarea></div>
      ${newPasswordFields()}
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="restore" type="button">Back</button><button class="btn" type="submit">Restore wallet</button></div>
  </form>`,

  startKey: () => html`${top(false)}<form class="pad" data-form="start-key">
    ${head('Start with a private key', 'One account, with a password you set now.', 'restore')}
    <div class="card field-group">
      <div><label for="sk">Private key</label><input id="sk" name="key" type="password" autocomplete="off" spellcheck="false" placeholder="64 hexadecimal characters" required></div>
      ${newPasswordFields()}
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="restore" type="button">Back</button><button class="btn" type="submit">Open wallet</button></div>
  </form>`,

  startJson: () => html`${top(false)}<form class="pad" data-form="start-json">
    ${head('Start with a keystore file', 'One account, with a password you set now.', 'restore')}
    <div class="card field-group">
      ${keyfileField('startJson')}
      <div><label for="kp">Password of the file</label><input id="kp" name="filePassword" type="password" autocomplete="off" required></div>
      ${newPasswordFields('New password for this wallet (at least 8 characters)')}
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="restore" type="button">Back</button><button class="btn" type="submit">Open wallet</button></div>
  </form>`,

  backup: () => html`${top(false)}<div class="pad">
    <div class="head"><div><h1>Write down these 12 words</h1><p class="muted">They are the only way to restore ${view.wallet ? esc(view.wallet) : 'your wallet'}.</p></div></div>
    <div class="card">${words(view.mnemonic)}</div>
    <div class="note warn">Anyone who has these words can take your coins. Write them on paper. Do not photograph them or store them online. OysBio will never ask for them.</div>
    <div class="spacer"></div>
    <button class="btn" data-act="backup-done" type="button">I wrote the words down</button>
  </div>`,

  unlock: () => html`<form class="pad" data-form="unlock">
    ${hero('Welcome back.', 'Enter your password to unlock.')}
    <div class="card field-group">
      <div><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required autofocus></div>
      <button class="btn" type="submit">Unlock</button>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <p class="small muted center">Forgot the password? <button class="link" data-act="go" data-view="reset" type="button">Erase this wallet</button> and restore it with your recovery phrase.</p>
  </form>`,

  reset: () => html`${top(false)}<form class="pad" data-form="reset">
    <div class="head"><div><h1>Erase this wallet</h1><p class="muted">This cannot be undone.</p></div></div>
    <div class="note bad">Every account is removed from this browser. Without your recovery phrase (and the private keys of imported accounts) the coins are lost for good.</div>
    <div class="card"><label for="cf">Type RESET to confirm</label><input id="cf" name="confirm" autocomplete="off" required></div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="home" type="button">Cancel</button><button class="btn danger" type="submit">Erase wallet</button></div>
  </form>`,

  home: () => {
    if (allNow()) return homeAll();
    const a = st.accounts[st.selected];
    const raw = coinShown();
    const bal = raw != null ? units(raw, 18, 4) : '…';
    const t = withVault();
    if (!st.network.oysbio && (tab === 'nfts' || tab === 'chat')) tab = 'tokens'; // NFTs and Chat are tabs of OysBio networks only
    if (tab === 'mail' && !mailUi.tabbed()) tab = 'tokens'; // Email: OysBio Chain (Mainnet) only, where OysBio Mail lives
    return html`${top(true)}<div class="pad">
      <section class="wallet-card">
        <button class="acct" data-act="go" data-view="accounts" type="button" title="Accounts: ${esc(a.name)}">${rings(a.address, 'tiny')}${(st.wallets || []).length > 1 && a.type === 'hd' ? html`<span class="acct-wallet">${esc(walletName(a))}</span>` : ''}${nameOf(a.address) ? html`<b class="oname">${esc(nameOf(a.address).name)}</b>` : esc(a.name)}${ic('down')}</button>
        ${t ? html`<button class="balance tot" data-act="tot-split" type="button" aria-expanded="${splitOpen}" aria-controls="split-slot" title="Account and Quantum vault">` : html`<div class="balance">`}${st.network.oysbio ? html`<img class="bal-coin" src="icons/coin.svg" alt="">` : ''}<span id="bal" data-size="${sizeOf(bal)}">${esc(bal)}</span><small id="bal-unit">${t && !t.unavailable ? html`Total ${esc(st.network.symbol)}` : esc(st.network.symbol)}</small>${t ? html`</button>` : html`</div>`}
        <div id="split-slot">${splitHtml()}</div>
        <div id="fiat-slot">${fiatTotalHtml()}</div>
        <div class="addr-row"><button class="addr" data-act="copy" data-text="${esc(a.address)}" type="button" title="Copy address">${esc(short(a.address))}${ic('copy')}</button>${st.network.testnet ? html`<span class="tag band">Testnet coins have no value</span>` : ''}</div>
        <div id="pq-slot">${pqLineHtml()}</div>
      </section>
      ${homeActionsHtml()}
      <div id="inbox-slot">${inboxBandHtml()}</div>
      ${noteHtml()}
      <section class="holdings">
      <div class="tabs" role="tablist">
        ${[['tokens', 'Tokens'], ...(st.network.oysbio ? [['nfts', 'NFTs'], ['chat', 'Chat']] : []), ...(mailUi.tabbed() ? [['mail', 'Email']] : []), ['activity', 'Activity']].map(([k, l]) => html`<button role="tab" aria-selected="${tab === k}" data-act="tab" data-tab="${k}" type="button"${k === 'chat' ? html` aria-label="${chatTabLabel()}"` : k === 'mail' ? html` aria-label="${mailUi.tabAria()}"` : ''}>${k === 'mail' ? mailUi.tabHtml() : l}${k === 'nfts' && pf && pf.nfts.length ? html` <span class="count">${pf.nfts.length}</span>` : k === 'chat' ? chatCountHtml() : ''}</button>`)}
      </div>
      <div class="card list" id="list">${listHtml()}</div>
      </section>
      <nav class="foot"><button class="link" data-act="go" data-view="accounts" type="button">${ic('user')}Accounts</button>${st.network.explorer ? html`<a href="${esc(httpUrl(`${st.network.explorer}/address/${a.address}`))}" target="_blank" rel="noreferrer">${ic('globe')}Explorer</a>` : ''}<button class="link" data-act="go" data-view="settings" type="button">${ic('tune')}Settings</button></nav>
    </div>`;
  },

  names: () => {
    const a = st.accounts[st.selected], h = view.held;
    // reached by Back from a names screen: read the names again
    if (!h) { call('nameHeld').then((held) => { if (view.name === 'names' && !view.held) { view.held = held; render().catch(() => {}); } }).catch(() => {}); return html`${top(true)}<div class="pad">${head('Wallet names', '', 'accounts')}<div class="card"><p class="muted">Reading…</p></div></div>`; }
    if (!h.on) return html`${top(true)}<div class="pad">${head('Wallet names', '', 'accounts')}<div class="card">Wallet names are not on this network.</div></div>`;
    // while a confirmation is open: only the name it is about (none for cancelling signatures), one thing at a time
    const ask = view.ask;
    const rows = !ask ? h.names : ask.action === 'cancel' ? [] : h.names.filter((nm) => nm.name === ask.name);
    return html`${top(true)}<div class="pad">
    ${head('Wallet names', html`${esc(a.name)} <span class="mono">${esc(short(a.address))}</span>`, 'accounts')}
    ${nameAskHtml(h)}
    ${ask ? '' : primaryHintHtml(h)}
    ${noteHtml()}
    ${rows.length ? html`<section class="card list">${rows.map((nm) => heldRowHtml(h, nm))}</section>` : ask ? '' : html`<div class="card"><p class="muted">This account holds no name.</p></div>`}
    ${ask ? '' : html`<details class="small muted nm-help"><summary>Another name: ${esc(coinsOf(h.fee, h.symbol))} once, never expires. <u>More</u></summary>The primary name is the one shown for this account. The first name is free and renews free for the account that registered it (one free renewal per account a year).${h.v16 ? ' A free name received from another account does not renew: keep it forever for the fee once, or it runs out.' : ''} Another name costs ${esc(coinsOf(h.fee, h.symbol))} once: no yearly fee, it never expires. Names are NFTs: a transferred name takes its payments with it.${h.v15 ? ' A name you receive is never made primary for you: pick it with Make primary.' : ''}</details>
    ${h.v15 ? html`<button class="link small" data-act="nm-sigs" type="button"${busy ? ' disabled' : ''}>Cancel unused name signatures</button>` : ''}`}
    <div class="spacer"></div>
    ${ask ? '' : html`<button class="btn" data-act="name-buy" type="button"${busy ? ' disabled' : ''}>${Number(h.registrationFee) > 0 ? html`Buy another name: ${esc(coinsOf(h.registrationFee, h.symbol))} once` : 'Add a free name'}</button>`}
  </div>`;
  },
  nameTransfer: () => {
    const t = view.tf, h = view.held;
    return html`${top(true)}<form class="pad" data-form="name-transfer">
    ${head(html`Transfer ${esc(t.name)}`, 'The name and what is sent to it go to the new address.', 'names')}
    <div class="card field-group">
      <div><label for="nt-to">To address</label><input id="nt-to" name="to" class="mono" autocomplete="off" spellcheck="false" placeholder="0x…" value="${esc(t.to || '')}"${t.quote ? ' readonly' : ''}></div>
      <div><label for="nt-again">The same address again</label><input id="nt-again" name="again" class="mono" autocomplete="off" spellcheck="false" placeholder="0x…" value="${esc(t.again || '')}"${t.quote ? ' readonly' : ''}></div>
    </div>
    ${t.quote ? html`<div class="note bad" id="nt-warn" data-name-warn><b>${esc(transferWarning(t.name, t.to))}</b> Only the holder of that address can send it back. Network fee at most ${esc(coinsOf(t.quote.maxFee, h.symbol))}.</div>` : ''}
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="names" type="button">Cancel</button><button class="btn${t.quote ? ' danger' : ''}" type="submit"${busy ? ' disabled' : ''}>${t.quote ? html`Transfer ${esc(t.name)}` : 'Review'}</button></div>
  </form>`;
  },
  // the optional name step: right after a new wallet's words (Skip leaves the wallet as it is), or later from Accounts
  pickName: () => {
    const a = st.accounts[st.selected];
    const p = view.pick || (view.pick = { q: '' });
    return html`${top(!view.first)}<form class="pad" data-form="name-pick">
    ${view.first ? html`<div class="head"><div><h1>Pick a name for your wallet</h1><p class="muted">Optional and free. Easier to remember than 0x…</p></div></div>` : view.paid ? head('Buy another name', html`${esc(coinsOf(view.paid.price, view.paid.symbol))} once, paid from this account. No yearly fee, never expires.`, 'names') : head('Add a wallet name', 'Optional and free. Easier to remember than 0x…', 'accounts')}
    <div class="card field-group nm-pick">
      <div><label for="nmq">Wallet name</label><input id="nmq" name="name" maxlength="10" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="yourname" value="${esc(p.q)}"${p.work ? ' disabled' : ' autofocus'}></div>
      ${nameLineHtml(p)}
      ${nameAltsHtml(p)}
      <p class="small muted">For ${esc(a.name)} <span class="mono">${esc(short(a.address))}</span> on ${esc(st.network.name)}. ${view.paid ? html`This account already holds a name. This one costs <b>${esc(coinsOf(view.paid.price, view.paid.symbol))} once</b> (to the fee vault) plus network fees. It never expires: no yearly fee, no renewal.` : 'The first name is free for 365 days and renews free; another name is bought once and never expires.'} Shorter names take this device longer to prepare (5 characters: a few minutes). The wallet works the same without one.</p>
    </div>
    ${p.work ? html`<div class="note ok nm-work" role="status"><span id="nm-work">${esc(p.work)}</span>${p.pct != null ? html`<progress id="nm-bar" max="100" value="${p.pct}" aria-label="Proof of work"></progress><span class="small">Keep this window open.</span>` : ''}</div>` : ''}
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row">${p.work && p.pct != null ? html`<button class="btn ghost" data-act="pow-stop" type="button">Stop</button>` : html`<button class="btn ghost" data-act="name-skip" type="button"${p.work ? ' disabled' : ''}>${view.first ? 'Skip' : 'Cancel'}</button>`}<button class="btn" id="nm-go" type="submit"${nameFree(p) && !p.work ? '' : ' disabled'}>${view.paid ? html`Buy for ${esc(coinsOf(view.paid.price, view.paid.symbol))} once` : 'Take this name'}</button></div>
  </form>`;
  },
  nameDone: () => {
    const a = st.accounts[st.selected];
    return html`${top(false)}<div class="pad nm-done">
    <div class="nm-ring">${rings(a.address)}</div>
    <p class="kicker center">This is your wallet name</p>
    <h1 class="oname nm-hero">${esc(view.done)}</h1>
    <p class="mono center">${esc(short(a.address))}</p>
    <p class="muted center">Friends can send to <b>${esc(view.done)}</b> instead of the long address. The wallet always shows the address next to the name.</p>
    <p class="small muted center">${isPermanentExpiry(view.expiry) ? 'Never expires: bought once, no yearly fee.' : html`${esc(expiryWords(view.expiry))}. It renews free from Accounts, Manage names.`}</p>
    <div class="spacer"></div>
    <button class="btn" data-act="go" data-view="${view.first ? 'home' : 'accounts'}" type="button">${view.first ? 'Open my wallet' : 'Done'}</button>
  </div>`;
  },

  receive: () => {
    const a = st.accounts[st.selected];
    const nm = nameOf(a.address);
    // a request (Amount): the QR holds an EIP-681 link with this address and the amount; Pay in OysBio Wallet fills both in
    const r = view.req && view.req.net === st.network.key && same(view.req.address, a.address) ? view.req : null;
    if (r) return html`${top(true)}<div class="pad">
      ${head('Receive', html`Payment request on ${esc(st.network.name)}`)}
      <div class="card center qr-card">${qrHtml(r.link, `Payment request: ${r.amount} ${r.symbol} to ${a.address}`)}<p class="r-req"><b>${esc(trim(r.amount, 18))}</b><small>${esc(r.symbol)}</small></p><p class="r-to">to <b${nm ? html` class="oname"` : ''}>${esc(nm ? nm.name : a.name)}</b></p><div class="mono big">${whole(a.address)}</div></div>
      <div class="row"><button class="btn ghost" data-act="req-clear" type="button">Remove amount</button><button class="btn" data-act="copy" data-text="${esc(r.link)}" data-done="Link copied" type="button">Copy link</button></div>
      <p class="small muted r-fine">Scanned with Pay in OysBio Wallet, the receiver and the amount are filled in; the payer still checks and approves.${r.token ? html` The payer needs ${esc(r.symbol)} in their token list.` : ''}</p>
      ${noteHtml()}
    </div>`;
    const open = !!view.reqOpen, typed = view.reqTyped || {};
    const pill = open ? html`<button class="req-pill" data-act="req-close" type="button">${ic('close')}Cancel</button>` : html`<button class="req-pill" data-act="req-open" type="button" title="Ask for an amount">${ic('plus')}Amount</button>`;
    const ask = html`<form class="req-row" data-form="req-amount"><input id="rqv" name="amount" inputmode="decimal" autocomplete="off" placeholder="Amount" aria-label="Amount to request" maxlength="40" value="${esc(typed.amount || '')}" autofocus><select id="rqa" name="asset" aria-label="Asset">${reqOptions(typed.asset || '')}</select><button class="btn" type="submit">Show code</button></form>`;
    return html`${top(true)}<div class="pad">
      ${head('Receive', html`Your address on ${esc(st.network.name)}`)}
      ${nm ? html`<div class="card center qr-card">${pill}${qrHtml(a.address)}<p class="r-oname">${esc(nm.name)}</p><div class="mono big">${whole(a.address)}</div></div>
      ${open ? ask : html`<div class="row"><button class="btn ghost" data-act="copy" data-text="${esc(nm.name)}" data-done="Name copied" type="button">Copy name</button><button class="btn" data-act="copy" data-text="${esc(a.address)}" type="button">Copy address</button></div>`}
      <p class="small muted r-fine">In OysBio Wallet, senders can type <b>${esc(nm.name)}</b> on ${esc(st.network.name)}. The QR code holds the address.</p>` : html`<div class="card center qr-card">${pill}${qrHtml(a.address)}<p class="r-name">${esc(a.name)}</p><div class="mono big">${whole(a.address)}</div></div>
      ${open ? ask : html`<button class="btn" data-act="copy" data-text="${esc(a.address)}" type="button">Copy address</button>`}`}
      <p class="small muted r-fine">This address receives ${esc(st.network.symbol)} and tokens on ${esc(st.network.name)}. The same address works on every EVM network, but what is sent on one network shows only on that network.</p>
      ${noteHtml()}
    </div>`;
  },

  // Pay: one place to pay by code, wallet names, mail storage and oysbio.com; every payment opens a review first
  pay: () => {
    const n = st.network, main = n.oysbio && !n.testnet, on = oysNet();
    const scan = inTab ? html`<button class="nav-row" data-act="go" data-view="payScan" type="button">` : html`<a class="nav-row" href="popup.html?view=payScan" target="_blank" rel="noopener">`;
    return html`${top(true)}<div class="pad">
      ${head('Pay', esc(n.name))}
      <div class="card nav-set pay-set">
      ${scan}<span class="fi">${ic('scan')}</span><span class="grow"><b>Scan a QR code</b><span class="small muted">${inTab ? 'Payment codes and links' : 'Opens a tab for the camera'}</span></span>${ic('next')}${inTab ? html`</button>` : html`</a>`}
      ${n.oysbio ? html`<button class="nav-row" data-act="name-add" type="button"><span class="fi">${ic('user')}</span><span class="grow"><b>Wallet name</b><span class="small muted">${main ? 'First name free · another 1,000 OYS, once' : 'Your first name is free'}</span></span>${ic('next')}</button>` : ''}
      <button class="nav-row" data-act="go" data-view="payMail" type="button"><span class="fi">${ic('box')}</span><span class="grow"><b>Mail storage</b><span class="small muted">${MAIL_STORAGE.mb} MB for a year · 1,000 OYS</span></span>${ic('next')}</button>
      ${on ? html`<button class="nav-row" data-act="${on.key === n.key ? 'go' : 'pay-oys'}" data-view="payOys" type="button"><span class="fi">${ic('globe')}</span><span class="grow"><b>${esc(PAY_SITE)}</b><span class="small muted">Plans from 25 OYS a month · top up</span></span>${ic('next')}</button>` : html`<div class="nav-row static"><span class="fi">${ic('globe')}</span><span class="grow"><b>${esc(PAY_SITE)}</b><span class="small muted">Plans and balance top-up</span></span><span class="tag st">Coming soon</span></div>`}
      </div>
      <form class="pay-link" data-form="pay-link"><label for="pl">Paste a payment link</label><div class="pl-row"><input id="pl" name="link" maxlength="512" autocomplete="off" spellcheck="false" placeholder="ethereum:… · 0x… · yourname" required value="${esc(view.typed || '')}"><button class="btn ghost" type="submit">Read</button></div></form>
      ${noteHtml()}
      <p class="small muted r-fine">Every payment opens a review first: the full address, the fee and the total. Nothing is sent until you approve.</p>
    </div>`;
  },
  // the scanner, in its own tab (popup.html?view=payScan): the browser asks for the camera there
  payScan: () => html`${top(true)}<div class="pad">
      ${head('Scan a QR code', 'Payment codes and links only', 'pay')}
      <div id="scan-slot">${scanBoxHtml()}</div>
      <div class="row" id="scan-acts">${scanActsHtml()}</div>
      <form class="pay-link" data-form="pay-link"><label for="pl">Or paste a payment link</label><div class="pl-row"><input id="pl" name="link" maxlength="512" autocomplete="off" spellcheck="false" placeholder="ethereum:… · 0x… · yourname" required><button class="btn ghost" type="submit">Read</button></div></form>
      <input type="file" id="scan-img" accept="image/*" data-change="scan-file" hidden>
      ${noteHtml()}
    </div>`,
  // a code for another network: asked first, never switched on its own
  payNet: () => {
    const to = netOf(view.target), from = st.network;
    if (!to) return html`${top(true)}<div class="pad">${head('Switch network?', '', view.back || 'pay')}<div class="note bad">This network is not in the wallet any more.</div></div>`;
    return html`${top(true)}<div class="pad">
      ${head('Switch network?', '', view.back || 'pay')}
      <section class="card pay-net">
        <div class="pn-flow">${netIcon(from, 'pn-ic')}${ic('next')}${netIcon(to, 'pn-ic')}</div>
        <p>${esc(view.what || 'This payment is made on')} <b>${esc(to.name)}</b>. The wallet is on <b>${esc(from.name)}</b>.</p>
        <p class="small muted">Switching changes the network for connected sites too. Nothing is paid before you check and approve.</p>
      </section>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="${esc(view.back || 'pay')}" type="button">Cancel</button><button class="btn" data-act="pay-switch" type="button"${busy ? ' disabled' : ''}>Switch and continue</button></div>
    </div>`;
  },
  // oysbio.com: the code shown on the site, a plan, and only then the review (OysBioPay.pay(ref, product), pinned in core/pay.js)
  payOys: () => {
    const n = st.network, c = payContractOf(n.id), po = view.po || {}, link = view.link;
    if (!c) return html`${top(true)}<div class="pad">${head(esc(PAY_SITE), '', 'pay')}<div class="card"><p>Payments to ${esc(PAY_SITE)} are not open on ${esc(n.name)} yet.</p></div></div>`;
    const amount = html`<div class="po-amt"><label for="po-am">Amount</label><div class="s-line"><input id="po-am" name="amount" inputmode="decimal" autocomplete="off" placeholder="0" maxlength="40" value="${esc(po.amount || '')}"${link ? ' required autofocus' : ''}><span class="unit">${esc(n.symbol)}</span></div></div>`;
    if (link) return html`${top(true)}<form class="pad" data-form="pay-oys">
      ${head(html`Top up ${esc(PAY_SITE)}`, html`${esc(n.name)}${link.read ? html` · read from ${esc(link.read)}` : ''}`, view.back || 'pay')}
      <section class="card po-link">
        <dl class="kv"><dt>For</dt><dd>Balance top-up</dd><dt>Reference</dt><dd class="mono">${esc(short(link.ref))}</dd></dl>
        ${amount}
        <p class="small muted">The link does not say how much. Enter the amount to add to your ${esc(PAY_SITE)} balance.</p>
      </section>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="${esc(view.back || 'pay')}" type="button">Cancel</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Checking…' : 'Review'}</button></div>
    </form>`;
    const sel = PLAN_KEYS.includes(po.plan) ? po.plan : 'standard';
    return html`${top(true)}<form class="pad" data-form="pay-oys">
      ${head(esc(PAY_SITE), esc(n.name), 'pay')}
      <div class="card po-code"><label for="po-c">Top-up code</label><input id="po-c" name="code" class="mono" maxlength="64" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="for example k7m2-9xqa" required value="${esc(po.code || '')}"><p class="small muted po-hint">Shown on ${esc(PAY_SITE)} when you choose to pay with OysBio Wallet.</p></div>
      <div class="plans" role="radiogroup" aria-label="Plan">${PLAN_KEYS.map((k) => { const p = PLANS[k]; return html`<label class="plan"><input type="radio" name="plan" value="${k}"${k === sel ? ' checked' : ''}><b>${esc(p.label)}</b><span class="pp">${p.price ? html`${esc(p.price)} ${esc(n.symbol)}` : 'Any amount'}</span><span class="small muted">${p.price ? 'per month' : 'to your balance'}</span></label>`; })}</div>
      ${amount}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="pay" type="button">Cancel</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Checking…' : 'Review'}</button></div>
    </form>`;
  },
  // attachment storage of OysBio Mail: a plain transfer to the OysBio fee vault on Mainnet, from the mailbox account
  payMail: () => {
    const a = st.accounts[st.selected], main = st.network.key === MAIL_STORAGE.network;
    return html`${top(true)}<form class="pad" data-form="pay-mail">
      ${head('Mail storage', 'Attachment storage for OysBio Mail', 'pay')}
      <section class="card mail-plan">
        <div class="mp-top"><span class="fi">${ic('box')}</span><span class="grow"><b>${MAIL_STORAGE.mb} MB</b><span class="small muted">for ${MAIL_STORAGE.days} days</span></span><span class="mp-price"><b>1,000</b> OYS</span></div>
        <dl class="kv"><dt>Mailbox</dt><dd>${esc(a.name)} <span class="mono">${esc(short(a.address))}</span></dd><dt>Paid to</dt><dd>the OysBio fee vault <span class="mono">${esc(short(MAIL_STORAGE.to))}</span></dd><dt>Network</dt><dd>OysBio Mainnet</dd></dl>
      </section>
      <p class="small muted r-fine">Pay from the account you sign in to email.oys.bio with. Paying again adds a year to the time left.</p>
      ${main ? '' : html`<div class="note warn">Mail storage is paid on OysBio Mainnet. The wallet asks before it switches.</div>`}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="pay" type="button">Cancel</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Checking…' : 'Review'}</button></div>
    </form>`;
  },
  // after Pay now: sent, then confirmed or failed (watchPaid), and what to do next
  payDone: () => {
    const d = view.done, mail = d.kind === 'mail';
    const plan = mail ? null : PLANS[d.plan];
    const words = {
      pending: ['Payment sent', 'Waiting for the network to confirm it.', 'check'],
      confirmed: ['Payment confirmed', mail ? 'The payment is on the chain.' : `${PAY_SITE} reads it from the chain.`, 'check'],
      failed: ['Payment failed', 'The network refused it: only the network fee was paid.', 'alert'],
      slow: ['Not confirmed yet', 'The network has not confirmed it yet. Check it on the explorer.', 'alert'],
    }[d.state] || ['Payment sent', '', 'check'];
    const what = mail ? `${MAIL_STORAGE.mb} MB mail storage · ${MAIL_STORAGE.days} days` : plan && plan.price ? `${plan.label} plan · 1 month` : 'Balance top-up';
    const steps = mail && d.state !== 'failed' ? html`<ol class="pd-steps"><li>Open email.oys.bio and sign in with this account.</li><li>Go to Settings, then Attachment storage.</li><li>Under Already paid, paste the transaction. It counts after ${MAIL_STORAGE.confirmations} confirmations.</li></ol>` : '';
    return html`${top(true)}<div class="pad">
      <div class="pd-head ${esc(d.state)}"><span class="pd-ic">${ic(words[2])}</span><div><h1>${esc(words[0])}</h1><p class="muted">${esc(words[1])}</p></div></div>
      <section class="card pd-card">
        <div class="rev-sum"><b>${esc(trim(d.amount, 18))}<small>${esc(d.symbol)}</small></b></div>
        <dl class="kv"><dt>To</dt><dd>${mail ? 'the OysBio fee vault' : esc(PAY_SITE)}</dd><dt>For</dt><dd>${esc(what)}</dd>${d.code ? html`<dt>Top-up code</dt><dd class="mono">${esc(d.code)}</dd>` : ''}<dt>Transaction</dt><dd><button class="link mono" data-act="copy" data-text="${esc(d.hash)}" data-done="Copied" type="button" title="Copy the transaction">${esc(short(d.hash))}${ic('copy')}</button></dd></dl>
      </section>
      ${steps}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row">${mail ? html`<a class="btn ghost" href="${esc(httpUrl(MAIL_STORAGE.site))}" target="_blank" rel="noopener">Open email.oys.bio</a>` : d.explorer ? html`<a class="btn ghost" href="${esc(httpUrl(`${d.explorer}/tx/${d.hash}`))}" target="_blank" rel="noreferrer">View on explorer</a>` : ''}<button class="btn" data-act="go" data-view="home" type="button">Done</button></div>
    </div>`;
  },

  // the amount first, then the receiver; once the fee is known, the same form shows what is about to be signed
  send: () => {
    if (view.pay) return payReview();
    const t = view.asset ? ((pf && pf.tokens) || []).find((x) => same(x.address, view.asset)) : null;
    const sym = t ? t.symbol : st.network.symbol;
    const icon = t ? (imageUrl(t.logo) ? html`<img class="av coin" src="${esc(imageUrl(t.logo))}" alt="">` : avatar(t.symbol)) : st.network.oysbio ? html`<img class="av coin" src="icons/coin.svg" alt="">` : netIcon(st.network);
    const q = view.quote;
    if (q) {
      const a = st.accounts[st.selected];
      const fee = q.split ? q.totalFee : q.maxFee;
      const total = t ? null : (() => { const x = toUnits(view.amount, 18), f = toUnits(fee, 18); return x == null || f == null ? null : plain(x + f, 18); })();
      const parts = q.split ? [Number(q.fromAccount) > 0 ? html`${coinPic(false)}from account ${esc(trim(q.fromAccount))} ${esc(st.network.symbol)}` : '', Number(q.fromVault) > 0 ? html`${coinPic(true)}from Quantum vault ${esc(trim(q.fromVault))} ${esc(st.network.symbol)}${q.trial ? ' (Trial)' : ''}` : ''].filter(Boolean) : [];
      const own = st.accounts.find((x) => same(x.address, view.to));
      const first = q.enough && !own && !sentBefore(view.to) ? html`<p class="rev-first">${ic('alert')}<span>${view.toName ? html`First time sending to ${esc(view.toName)}.` : 'First payment to this address.'} A payment cannot be taken back: compare the address once more.</span></p>` : '';
      return html`${top(true)}<form class="pad" data-form="send">
        ${head('Check and send', html`${esc(st.network.name)}${view.read ? html` · read from ${esc(view.read)}` : ''}`)}
        <input type="hidden" id="as" name="asset" value="${esc(view.asset || '')}"><input type="hidden" id="to" name="to" value="${esc(view.to || '')}"><input type="hidden" id="am" name="amount" value="${esc(view.amount || '')}">
        <section class="card rev">
          <div class="rev-sum">${icon}<b>${esc(view.amount)}<small>${esc(sym)}</small></b>${amountWorth(view.amount, view.asset)}</div>
          ${parts.length ? html`<p class="rev-split" id="rev-split">${parts.map((x) => html`<span>${x}</span>`)}</p>` : ''}
          <div class="rev-way"><span class="rail"><i></i></span>
            <div class="stop">From <b>${esc(a.name)}</b> <span class="mono">${esc(short(a.address))}</span></div>
            <div class="stop">To${view.toName ? html` <b>${esc(view.toName)}</b> <span class="nm-verified">${ic('check')}name verified on chain</span>` : ''}${own ? html` <b>${esc(own.name)}</b>, your own account` : ''}<span class="mono full">${whole(view.to)}</span></div></div>
          ${first}<dl class="kv"><dt>Fee, at most</dt><dd>${esc(feeText(fee))} ${esc(st.network.symbol)}${parts.length > 1 ? html` <span class="muted">(2 transactions)</span>` : ''}</dd>${total == null ? html`<dt>${esc(st.network.symbol)} balance</dt><dd>${esc(trim(q.balance))}</dd>` : html`<dt>Total, at most</dt><dd>${esc(trim(total, 9))} ${esc(st.network.symbol)}</dd>`}</dl>
        </section>
        ${q.split && Number(q.fromVault) > 0 ? html`${q.customRpc ? html`<div class="note warn">This network uses your own RPC. The check that key #${esc(String(q.key))} has not signed elsewhere trusts that RPC.</div>` : ''}${q.fresh ? html`<div class="note warn">This browser has not signed for this vault before. If another device signed a vault transfer that never arrived, send that one from there first.</div>` : ''}${parts.length > 1 ? html`<p class="small muted r-fine">The vault part goes first; if it fails, nothing else is sent.</p>` : ''}` : ''}
        ${q.enough ? '' : html`<div class="note bad">Not enough ${esc(st.network.symbol)} for the amount plus the fee.</div>`}
        ${noteHtml()}
        <div class="spacer"></div>
        <div class="row"><button class="btn ghost" data-act="send-edit" type="button"${busy ? ' disabled' : ''}>Edit</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Sending…' : 'Send now'}</button></div>
      </form>`;
    }
    const tv = !t && withVault() && !same(view.to, withVault().vaultAddress) ? withVault() : null;
    const src = tv ? view.src || 'auto' : '';
    const held = t ? units(t.balance, t.decimals) : tv ? units(src === 'vault' ? tv.vault || '0' : src === 'account' ? tv.account : tv.total) : pf ? units(pf.balance) : '…';
    const amount = view.amount || '';
    const who = whoHtml(view.to);
    return html`${top(true)}<form class="pad" data-form="send">
      ${head('Send', view.read ? html`Read from ${esc(view.read)}` : '')}
      <section class="card sendbox">
        <div class="s-asset">${icon}<span class="grow"><b>${esc(sym)}</b><span class="small muted">${esc(t ? t.name : st.network.name)}</span></span><span class="s-bal"><b>${esc(held)}</b>available</span>${ic('down')}<select id="as" name="asset" data-change="asset" aria-label="Asset">${assetOptions(view.asset)}</select></div>
        <div class="s-amount">
          <div class="s-line"><label for="am">Amount</label><input id="am" name="amount" inputmode="decimal" autocomplete="off" placeholder="0" required data-size="${sizeOf(amount)}" value="${esc(amount)}"><span class="unit">${esc(sym)}</span></div>
          <div class="s-fiat" id="am-fiat">${amountWorth(amount, view.asset)}</div>
          <div class="chips" role="group" aria-label="Amount as a share of your balance">${[25, 50, 75].map((p) => html`<button class="chip" data-act="pct" data-pct="${p}" type="button">${p}%</button>`)}<button class="chip" data-act="pct" data-pct="100" type="button">Max</button></div>
          <p class="small muted am-hint" id="am-hint" aria-live="polite">${esc(view.hint || '')}</p>
          ${tv ? html`<input type="hidden" name="src" value="${esc(src)}"><div class="chips s-src" role="group" aria-label="Pay from"><span class="small muted">From</span>${[['auto', 'Auto'], ['account', 'Account'], ['vault', 'Quantum vault']].map(([k, l]) => html`<button class="chip" data-act="src" data-src="${k}" type="button" aria-pressed="${src === k}">${l}</button>`)}</div>` : ''}
        </div>
      </section>
      <section class="card s-to">
        <label for="to">To</label><input id="to" name="to" autocomplete="off" spellcheck="false" placeholder="${nmOn() ? '0x address or wallet name' : '0x address'}" required value="${esc(view.to || '')}">
        <div id="to-who">${who}</div>
        ${picksHtml()}
      </section>
      ${note && note.kind === 'bad' && String(who).includes(String(esc(note.text))) ? '' : noteHtml()}
      <div class="spacer"></div>
      <div class="row">${backBtn('Cancel')}<button class="btn" type="submit"${busy ? ' disabled' : ''}>Review</button></div>
    </form>`;
  },

  // the private bridge: what it does and where it goes, read from the explorer; the private balance opens in the app
  // the bridge between other chains, inside the wallet: compare the routers, review, confirm (core/bridge.js)
  bridge: () => {
    if (st.network.testnet) return screens.bridgePool();
    const b = view.binfo;
    const mode = view.mode || 'standard';
    const aOf = (id) => (b && b.assets ? b.assets.find((a) => a.id === id) : null);
    const from = aOf(view.from);
    const to = aOf(view.to);
    const me = st.accounts[st.selected].address;
    const toWallet = !!to && to.evm && mode === 'standard' && !view.toEdit;
    const bal = view.bal && view.bal.for === view.from ? view.bal : null;
    const routes = view.routes && view.routesFor === brKey() ? view.routes : null;
    const opt = (list, sel) => joinHtml(list.map((a) => html`<option value="${esc(a.id)}"${a.id === sel ? ' selected' : ''}>${esc(a.chain)} · ${esc(a.symbol)}</option>`), '');
    const jobs = view.bjobs || [];
    const priv = mode === 'private';
    return html`${top(true)}<form class="pad" data-form="bridge">
      ${tradeHead('bridge', 'Between chains, from this wallet')}
      ${!b ?html`<div class="card"><div class="skeleton"></div><div class="skeleton"></div></div>` : !b.enabled ? html`<div class="note warn">${esc(b.reason)}</div>` : html`
      <div class="card field-group">
        <div class="swap-row"><div><label for="bf">From</label><select id="bf" name="from" data-change="bridge">${opt(b.assets.filter((a) => a.chainId), view.from)}</select></div>
          <div><label for="am">Amount</label><input id="am" name="amount" inputmode="decimal" autocomplete="off" required value="${esc(view.amount || '')}"></div></div>
        <p class="small muted am-hint" id="br-bal">${brBalHtml(bal)}</p>
        <div><label for="bt">To</label><select id="bt" name="to" data-change="bridge">${opt(b.assets, view.to)}</select></div>
        ${toWallet ? html`<p class="small br-to" id="br-to">To this wallet on ${esc(to.chain)} <span class="mono">${esc(short(me))}</span> <button class="link" data-act="bto" type="button">Change</button></p><input type="hidden" name="recipient" value="">`
          : html`<div><label for="br">To, on ${esc(to ? to.chain : '')}${to && to.evm ? html` <button class="link" data-act="bmine" type="button">Use this wallet</button>` : ''}</label><input id="br" name="recipient" autocomplete="off" spellcheck="false" placeholder="${esc((to && to.addressHint) || 'Address')}" value="${esc(view.recipient || '')}" required></div>`}
        <button class="br-private" type="button" role="switch" aria-checked="${priv}" data-act="bmode" data-mode="${priv ? 'standard' : 'private'}"><span class="grow"><b>${ic('veil')}Private route</b><span class="small muted">${priv ? 'Use a receiving address new to this wallet' : 'Payment and payout not matched on the chains'}</span></span><i aria-hidden="true"></i></button>
      </div>
      ${Number.isInteger(b.feeBps) && b.feeBps > 0 ? html`<p class="small muted" id="br-fee">Each route's cost includes the ${esc((b.feeBps / 100).toFixed(b.feeBps % 100 ? 2 : 0))}% OysBio fee, the router's fee and the network fee.</p>` : ''}
      <div id="br-routes">${routes ? brRoutesHtml(routes, to) : ''}</div>`}
      ${noteHtml()}
      <div id="br-jobs">${brJobsHtml(jobs)}</div>
      <div class="spacer"></div>
      <div class="row">${backBtn('Cancel')}<button class="btn" type="submit" id="br-go"${busy || !b || !b.enabled ? ' disabled' : ''}>${routes ? 'Review' : 'Compare routes'}</button></div>
    </form>`;
  },

  bridgeReview: () => {
    const p = view.plan;
    const fee = view.fee || {};
    const pct = p.costPct != null ? ` (${(p.costPct * 100).toFixed(2)}%)` : '';
    return html`${top(true)}<div class="pad">
      ${head('Review', html`${esc(p.fromChain)} → ${esc(p.toChain)}`, 'bridge')}
      <dl class="card kv" id="br-review">
        <dt>You send</dt><dd>${esc(units(p.amount, p.fromDecimals, 8))} ${esc(p.fromSymbol)}<br><span class="small muted">on ${esc(p.fromChain)}</span></dd>
        <dt>They receive</dt><dd>about ${esc(units(p.amountOut, p.toDecimals, 8))} ${esc(p.toSymbol)}<br><span class="small muted">at least ${esc(units(p.minOut, p.toDecimals, 8))}, on ${esc(p.toChain)}</span></dd>
        <dt>To</dt><dd class="mono">${esc(p.recipient)}</dd>
        <dt>Route</dt><dd>${esc(BR_NAMES[p.router] || p.router)}${p.mode === 'private' ? ', confidential' : ''}</dd>
        <dt>Cost</dt><dd>${p.totalUsd != null ? esc(brUsd(p.totalUsd)) : ''}${esc(pct)}<br><span class="small muted">includes OysBio's 2%</span></dd>
        <dt>Time</dt><dd>${esc(brTime(p.timeSec))}</dd>
        <dt>Network fee</dt><dd>${fee.short ? html`<span class="small bad">Not enough ${esc(fee.symbol)} on ${esc(p.fromChain)} for this amount and its network fee.</span>` : fee.error ? html`<span class="small">${esc(fee.error)}</span>` : fee.maxFee ? html`at most ${esc(feeText(fee.maxFee))} ${esc(fee.symbol)}${fee.ofApprove ? (fee.transferMaxFee ? html` for the approval, then at most ${esc(feeText(fee.transferMaxFee))} ${esc(fee.symbol)} for the bridge` : ' for the approval, then the bridge') : ''}${fee.enough === false ? html`<br><span class="small bad">not enough ${esc(fee.symbol)} on ${esc(p.fromChain)}</span>` : ''}` : '—'}</dd>
      </dl>
      ${p.approve ? html`<p class="small muted">Two steps, both signed by this wallet: an approval of exactly ${esc(units(p.amount, p.fromDecimals, 8))} ${esc(p.fromSymbol)}, then the bridge.</p>` : ''}
      ${p.kind === 'deposit' ? html`<p class="small muted">Pays the router's one-time deposit address <span class="mono">${esc(short(p.depositAddress))}</span>, checked against the router's own signature. If it cannot be completed, everything goes back to this wallet.</p>` : html`<p class="small muted">The transaction goes to the router's own contract, checked by this wallet before signing. If it cannot be completed, the router pays it back to this wallet.</p>`}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="bridge" type="button">Back</button><button class="btn" data-act="bconfirm" type="button"${busy || fee.short || fee.enough === false ? ' disabled' : ''}>${busy ? 'Sending…' : 'Confirm'}</button></div>
    </div>`;
  },

  // the testnet: the private pool of the app (read only here)
  bridgePool: () => {
    const p = view.pinfo;
    const url = p ? p.url : `${(st.network.dex && st.network.dex.app) || 'https://app.oys.bio'}/private`;
    const fee = p && p.feeBps != null ? `${(p.feeBps / 100).toFixed(p.feeBps % 100 ? 2 : 0)}%` : '—';
    return html`${top(true)}<div class="pad">
      ${tradeHead('bridge', html`Private bridge · ${esc(st.network.name)}`)}
      <div class="card nav-row static"><span class="fi">${ic('shield')}</span><span class="grow"><b>Send without a trail</b><span class="small muted">On the chain, payments do not lead back to this wallet.</span></span></div>
      ${p && p.mode === 'xchain' ? html`<dl class="card kv" id="private-info">
        <dt>Status</dt><dd><span class="tag lime">Open</span></dd>
        <dt>Between</dt><dd>${esc(p.to.join(' · '))}</dd>
        <dt>Route</dt><dd>${esc(p.router)}, confidential<br><span class="small muted">solvers deliver from their own funds</span></dd>
        <dt>Fee</dt><dd>${esc(fee)} to the OysBio vault<br><span class="small muted">plus the network fee there</span></dd>
        <dt>OysBio Chain</dt><dd>in and out: soon</dd>
      </dl>` : p ? html`<dl class="card kv" id="private-info">
        <dt>Status</dt><dd>${p.enabled ? html`<span class="tag lime">Open</span>` : html`<span class="tag">Not open yet</span>`}</dd>
        <dt>In</dt><dd>${p.into ? html`from ${esc(p.into)}, over the OysBio bridge` : '—'}</dd>
        <dt>Out to</dt><dd>${p.to.length ? esc(p.to.join(' · ')) : '—'}${p.router ? html`<br><span class="small muted">beyond ${esc(p.into)} through ${esc(p.router)}</span>` : ''}</dd>
        <dt>Fee</dt><dd>${esc(fee)} to the OysBio vault${p.router ? html`<br><span class="small muted">plus the router fee beyond ${esc(p.into)}</span>` : ''}</dd>
        <dt>Gas</dt><dd>paid by the relayer</dd>
      </dl>` : html`<div class="card"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>`}
      ${p && p.reason ? html`<div class="note warn">${esc(p.reason)}</div>` : ''}
      <p class="small muted">Opens in the OysBio app.</p>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row">${backBtn()}<a class="btn${p && p.enabled ? '' : ' ghost'}" id="private-open" href="${esc(httpUrl(url))}" target="_blank" rel="noreferrer">Open private bridge</a></div>
    </div>`;
  },

  // every network: its chain id and RPC; change an RPC, remove an added network, add one
  networks: () => html`${top(true)}<div class="pad">
    ${head('Networks', 'Each one reached through its RPC', 'settings')}
    <div class="card list net-list">${st.networks.map((n) => html`<div class="item"><span class="grow"><span>${esc(n.name)}${n.key === st.network.key ? html` <span class="tag lime">In use</span>` : ''}</span><span class="small muted mono">${esc(n.id)} · ${esc(hostOf(n.rpc))}${n.rpcCustom ? ' (yours)' : ''}</span></span><button class="link" data-act="net-edit" data-key="${esc(n.key)}" type="button">RPC</button>${n.custom ? html`<button class="link danger" data-act="net-remove" data-key="${esc(n.key)}" type="button">Remove</button>` : ''}</div>`)}</div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="settings" type="button">Back</button><button class="btn" data-act="go" data-view="network" type="button">Add a network</button></div>
  </div>`,

  // add an EVM network, or (with view.key) change the RPC of one
  network: () => {
    const n = view.key ? st.networks.find((x) => x.key === view.key) : null;
    const d = view.draft || {};
    return html`${top(true)}<form class="pad" data-form="network">
      ${head(n ? html`RPC of ${esc(n.name)}` : 'Add a network', n ? html`Chain ${esc(n.id)}` : 'Any EVM network', 'networks')}
      <div class="card field-group">
        ${n ? '' : html`<div><label for="nn">Network name</label><input id="nn" name="name" autocomplete="off" required maxlength="32" value="${esc(d.name || '')}"></div>`}
        <div><label for="nr">RPC address</label><input id="nr" name="rpc" autocomplete="off" spellcheck="false" placeholder="https://…" ${n ? '' : 'required'} value="${esc(d.rpc != null ? d.rpc : n ? n.rpc : '')}"></div>
        ${n ? '' : html`<div class="two"><div><label for="nc">Chain ID</label><input id="nc" name="chainId" inputmode="numeric" autocomplete="off" required value="${esc(d.chainId || '')}"></div><div><label for="ns">Coin symbol</label><input id="ns" name="symbol" autocomplete="off" required maxlength="8" value="${esc(d.symbol || '')}"></div></div>
        <div><label for="ne">Block explorer (optional)</label><input id="ne" name="explorer" autocomplete="off" spellcheck="false" placeholder="https://…" value="${esc(d.explorer || '')}"></div>`}
      </div>
      <p class="small muted">${n ? (n.rpcDefault ? html`Leave it empty to go back to the built-in RPC (${esc(hostOf(n.rpcDefault))}).` : 'The new RPC must answer for the same chain.') : 'The wallet checks the chain ID with the RPC first. The RPC sees your address: add only RPCs you trust.'}</p>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="networks" type="button">Cancel</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>${n ? 'Save RPC' : 'Add network'}</button></div>
    </form>`;
  },

  // OysBio DeFi swap: choose, review (the router's own quote), then sign
  swap: () => {
    const d = view.dex;
    const q = view.q;
    const sym = (a) => (!a ? st.network.symbol : ((d && d.tokens.find((t) => same(t.address, a))) || {}).symbol || short(a));
    const held = (a) => {
      if (!pf) return '';
      if (!a) return ` · ${units(pf.balance, 18, 4)}`;
      const t = pf.tokens.find((x) => same(x.address, a));
      return t ? ` · ${units(t.balance, t.decimals, 4)}` : '';
    };
    const opts = (sel) => joinHtml((d && d.tokens ? d.tokens : []).map((t) => {
      const v = t.address === 'native' ? '' : t.address;
      return html`<option value="${esc(v)}"${same(sel || '', v) ? ' selected' : ''}>${esc(t.symbol)}${t.listed ? '' : ' (not listed)'}${esc(held(v))}</option>`;
    }), '');
    const appUrl = (st.network.dex && st.network.dex.app) || 'https://app.oys.bio';
    const route = q ? (q.kind === 'swap' ? q.path.map((a, i) => (i === 0 ? q.fromSymbol : i === q.path.length - 1 ? q.toSymbol : st.network.symbol)).join(' → ') : q.kind === 'wrap' ? 'Wrap, 1 to 1' : 'Unwrap, 1 to 1') : '';
    const impactText = q ? (q.impact < 0.0001 ? '< 0.01%' : `${(q.impact * 100).toFixed(2)}%`) : '';
    const fee = q && q.kind === 'swap' ? (q.hops > 1 ? `${(0.3 * q.hops).toFixed(2)}% (${q.hops} pools)` : `0.30%${q.protocolFee === 'on' ? ' (0.05% to Treasury)' : ''}`) : 'none';
    return html`${top(true)}<form class="pad" data-form="swap">
      ${tradeHead('swap', html`${esc((d && d.name) || 'OysBio DeFi')} · ${esc(st.network.name)}`)}
      ${!d ? html`<div class="skeleton"></div><div class="skeleton"></div>` : !d.enabled ? html`<div class="note">${esc(d.reason)}</div>` : html`
      <div class="card field-group">
        <div class="swap-row"><div><label for="sf">You pay</label><select id="sf" name="from" data-change="swap">${opts(view.from)}</select></div>
          <div><label for="am">Amount</label><input id="am" name="amount" inputmode="decimal" autocomplete="off" required value="${esc(view.amount || '')}"></div></div>
        <div class="chips" role="group" aria-label="Amount as a share of your balance">${[25, 50, 75].map((p) => html`<button class="chip" data-act="pct" data-pct="${p}" type="button">${p}%</button>`)}<button class="chip" data-act="pct" data-pct="100" type="button">Max</button></div>
        <p class="small muted am-hint" id="am-hint" aria-live="polite">${esc(view.hint || '')}</p>
        <div><label for="stt">You get</label><select id="stt" name="to" data-change="swap">${opts(view.to)}</select></div>
      </div>
      ${q ? html`<dl class="card kv" id="swap-quote"><dt>You get</dt><dd>${q.kind === 'swap' ? 'about ' : ''}${esc(units(q.amountOut, q.toDecimals))} ${esc(q.toSymbol)}${q.kind === 'swap' ? html`<br><span class="small muted">at least ${esc(units(q.minOut, q.toDecimals))}</span>` : ''}</dd><dt>Route</dt><dd>${esc(route)}</dd><dt>Price impact</dt><dd>${esc(impactText)}</dd><dt>Pool fee</dt><dd>${esc(fee)}</dd><dt>Network fee, at most</dt><dd>${esc(feeText(q.maxFee))} ${esc(st.network.symbol)}</dd></dl>
        ${q.needsApproval ? html`<p class="small muted">Your wallet first allows the router to use exactly ${esc(units(q.amountIn, q.fromDecimals))} ${esc(q.fromSymbol)}, then swaps: two confirmations.</p>` : ''}
        ${q.warnings.map((w) => html`<div class="note warn">${esc(w)} is not on the OysBio list. Anyone can create a token with any name: check its address first.</div>`)}
        ${q.impact > 0.05 ? html`<div class="note ${q.impact > 0.15 ? 'bad' : 'warn'}">This amount moves the price by ${esc(impactText)}.${q.impact > 0.15 ? ' Above 15% the wallet does not send it.' : ''}</div>` : ''}` : ''}`}
      ${noteHtml()}
      ${q ? '' : html`<p class="small muted center"><a href="${esc(httpUrl(`${appUrl}/trade`))}" target="_blank" rel="noreferrer">Open OysBio DeFi</a> for charts, pools and the NFT market.</p>`}
      <div class="spacer"></div>
      <div class="row">${backBtn('Cancel')}<button class="btn" type="submit"${busy || !d || !d.enabled || (q && q.impact > 0.15) ? ' disabled' : ''}>${q ? (q.kind === 'swap' ? (q.needsApproval ? 'Approve and swap' : 'Swap now') : q.kind === 'wrap' ? 'Wrap now' : 'Unwrap now') : 'Review'}</button></div>
    </form>`;
  },

  addToken: () => html`${top(true)}<form class="pad" data-form="add-token">
    ${head('Add a token', 'Tokens you hold are found automatically. Add one by hand if it is missing.')}
    <div class="card field-group">
      <div><label for="ta">Token contract address</label><input id="ta" name="address" autocomplete="off" spellcheck="false" placeholder="0x…" required></div>
      <p class="small muted">Anyone can create a token with any name. Check the address on the explorer before you trust it.</p>
    </div>
    ${pf && pf.tokens.some((t) => t.custom) ? html`<div class="card list"><h2>Added by you</h2>${pf.tokens.filter((t) => t.custom).map((t) => html`<div class="item">${avatar(t.symbol)}<span class="grow"><span>${esc(t.symbol)}</span><span class="small muted mono">${esc(short(t.address))}</span></span><button class="link" data-act="remove-token" data-address="${esc(t.address)}" type="button">Remove</button></div>`)}</div>` : ''}
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row">${backBtn('Cancel')}<button class="btn" type="submit">Add token</button></div>
  </form>`,

  nft: () => {
    const x = view.nft;
    const m = media.get(mediaKey(x)) || {};
    const multi = x.kind === 'ERC-1155';
    const link = m.imageUrl || m.metadataUrl;
    return html`${top(true)}<form class="pad" data-form="send-nft">
      ${head(esc(m.name || x.name), html`#${esc(x.tokenId.length > 24 ? x.tokenId.slice(0, 20) + '…' : x.tokenId)}`)}
      <div class="card nft-big c${tone(x.token)}">${nftArt(x, 'nft-big-art')}</div>
      ${m.description ? html`<p class="small muted nft-desc">${esc(m.description)}</p>` : ''}
      <dl class="card kv"><dt>Collection</dt><dd>${esc(x.name)}</dd><dt>Token ID</dt><dd class="mono">${esc(x.tokenId)}</dd><dt>Standard</dt><dd>${esc(x.kind)}${multi ? html` · you hold ${esc(x.amount)}` : ''}</dd><dt>Contract</dt><dd><a href="${esc(httpUrl(`${st.network.explorer}/address/${x.token}`))}" target="_blank" rel="noreferrer" class="mono">${esc(short(x.token))}</a></dd>${link ? html`<dt>Media</dt><dd><a href="${esc(httpUrl(link))}" target="_blank" rel="noreferrer">Open in a new tab</a></dd>` : ''}</dl>
      <div class="card field-group">
        <div><label for="to">Send to (0x address)</label><input id="to" name="to" autocomplete="off" spellcheck="false" required value="${esc(view.to || '')}"></div>
        ${multi ? html`<div><label for="am">How many (you hold ${esc(x.amount)})</label><div class="with-chip"><input id="am" name="amount" inputmode="numeric" autocomplete="off" required value="${esc(view.amount || '1')}"><button class="chip" data-act="pct" data-pct="100" type="button">Max</button></div></div>` : ''}
        ${view.quote ? html`<p class="small muted">Fee, at most ${esc(feeText(view.quote.maxFee))} ${esc(st.network.symbol)}</p>` : ''}
      </div>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row">${backBtn()}<button class="btn" type="submit"${busy ? ' disabled' : ''}>${view.quote ? (multi ? 'Send items' : 'Send NFT') : 'Review'}</button></div>
    </form>`;
  },

  // every wallet (recovery phrase) with its accounts, then the imported keys
  accounts: () => {
    // the row uses the account; its address can be copied without switching to it
    const row = ([a, i]) => html`<div class="item acc${i === st.selected ? ' on' : ''}"><button class="acc-main" data-act="select" data-index="${i}" type="button" title="Use ${esc(a.name)}">${rings(a.address)}<span class="grow"><span><span class="acc-n">${nameOf(a.address) ? html`<b class="oname">${esc(nameOf(a.address).name)}</b> <span class="muted">${esc(a.name)}</span>` : esc(a.name)}</span>${i === st.selected ? html`<span class="tag lime">Active</span>` : ''}</span><span class="small muted mono">${esc(short(a.address))}</span></span></button><button class="acc-edit" data-act="rename" data-kind="account" data-index="${i}" type="button" aria-label="Rename ${esc(a.name)}" title="Rename">${ic('edit')}</button><button class="acc-copy" data-act="copy" data-text="${esc(a.address)}" type="button" aria-label="Copy the address of ${esc(a.name)}" title="${esc(a.address)}">${ic('copy')}Copy</button></div>`;
    const group = (title, sub, rows, add = '', wid = null) => html`<section class="card list group"><div class="group-head"><span class="grow"><b>${title}</b>${wid == null ? '' : html`<button class="g-edit" data-act="rename" data-kind="wallet" data-index="${wid}" type="button" aria-label="Rename ${title}" title="Rename">${ic('edit')}</button>`}<span class="small muted">${sub}</span></span>${add}</div>${rows}</section>`;
    const all = st.accounts.map((a, i) => [a, i]);
    const keys = all.filter(([a]) => a.type === 'key');
    const n = st.wallets.length;
    return html`${top(true)}<div class="pad">
      ${head('Accounts', [n ? `${n} wallet${n === 1 ? '' : 's'}` : '', keys.length ? `${keys.length} imported` : ''].filter(Boolean).join(', ') + ' · tap one to use it')}
      ${nameCardHtml()}
      ${noteHtml()}
      ${st.wallets.map((w) => group(esc(w.name), 'Recovery phrase', joinHtml(all.filter(([a]) => a.type === 'hd' && (a.wallet || 0) === w.id).map(row), ''), html`<button class="link" data-act="add-account" data-wallet="${w.id}" type="button">+ Account</button>`, w.id))}
      ${keys.length ? group('Imported', 'Private key or keystore file', joinHtml(keys.map(row), '')) : ''}
      <div class="spacer"></div>
      <div class="row"><button class="btn" data-act="go" data-view="addWallet" type="button">Add a wallet or import</button></div>
    </div>`;
  },

  // a new name for an account (also an imported one) or a wallet; it stays in this browser and no site sees it
  rename: () => {
    const isW = view.kind === 'wallet';
    const cur = isW ? (st.wallets.find((w) => w.id === view.index) || {}).name : (st.accounts[view.index] || {}).name;
    const a = isW ? null : st.accounts[view.index];
    return html`${top(true)}<form class="pad" data-form="rename">
    ${head(isW ? 'Rename wallet' : 'Rename account', isW ? 'The name of this recovery phrase and its group of accounts.' : (a && a.type === 'key' ? 'An imported account.' : 'An account of a recovery phrase.'), 'accounts')}
    ${a ? html`<div class="card item acc rn-who">${rings(a.address)}<span class="grow"><span>${esc(a.name)}</span><span class="small muted mono">${esc(short(a.address))}</span></span></div>` : ''}
    <div class="card field-group">
      <div><label for="rn">Name</label><input id="rn" name="name" value="${esc(cur || '')}" maxlength="32" autocomplete="off" spellcheck="false" required autofocus></div>
      <p class="small muted">Up to 32 characters. The name is kept only in this wallet, encrypted with your password. Sites and the chain never see it.</p>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="accounts" type="button">Cancel</button><button class="btn" type="submit">Save name</button></div>
  </form>`;
  },

  addWallet: () => html`${top(true)}<div class="pad">
    ${head('Add a wallet', 'A new wallet, or one you already have elsewhere.', 'accounts')}
    <div class="card nav-set">
    <button class="nav-row" data-act="new-wallet" type="button"><span class="fi">${ic('wallet')}</span><span class="grow"><b>Create a new wallet</b><span class="small muted">A new recovery phrase with its own accounts</span></span>${ic('next')}</button>
    <button class="nav-row" data-act="go" data-view="importPhrase" type="button"><span class="fi">${ic('words')}</span><span class="grow"><b>Import a recovery phrase</b><span class="small muted">12 or 24 words of another wallet</span></span>${ic('next')}</button>
    <button class="nav-row" data-act="go" data-view="importKey" type="button"><span class="fi">${ic('key')}</span><span class="grow"><b>Import a private key</b><span class="small muted">64 hexadecimal characters</span></span>${ic('next')}</button>
    <button class="nav-row" data-act="go" data-view="importJson" type="button"><span class="fi">${ic('file')}</span><span class="grow"><b>Import a keystore file (JSON)</b><span class="small muted">The encrypted file from geth, MyEtherWallet and others</span></span>${ic('next')}</button>
    </div>
    <p class="small muted">An imported private key or keystore file is not covered by any recovery phrase: keep your own copy.</p>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,

  importPhrase: () => html`${top(true)}<form class="pad" data-form="import-phrase">
    ${head('Import a recovery phrase', 'It becomes a separate wallet here, with its own accounts.', 'addWallet')}
    <div class="card field-group">
      <div><label for="ph">Recovery phrase (12 or 24 words)</label><textarea id="ph" name="mnemonic" autocomplete="off" spellcheck="false" required></textarea></div>
<div><label for="phn">Name <span class="muted">(optional)</span></label><input id="phn" name="name" maxlength="32" autocomplete="off" spellcheck="false" placeholder="For example Savings"></div>
      <p class="small muted">Type the words in order, separated by spaces. They are stored only in this browser, encrypted with your password.</p>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="addWallet" type="button">Back</button><button class="btn" type="submit">Import wallet</button></div>
  </form>`,

  importKey: () => html`${top(true)}<form class="pad" data-form="import-key">
    ${head('Import a private key', 'The account is added under Imported.', 'addWallet')}
    <div class="card field-group">
      <div><label for="pk">Private key</label><input id="pk" name="key" type="password" autocomplete="off" spellcheck="false" placeholder="64 hexadecimal characters" required></div>
<div><label for="pkn">Name <span class="muted">(optional)</span></label><input id="pkn" name="name" maxlength="32" autocomplete="off" spellcheck="false" placeholder="For example Savings"></div>
      <p class="small muted">Imported accounts are not covered by a recovery phrase: keep the private key yourself.</p>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="addWallet" type="button">Back</button><button class="btn" type="submit">Import</button></div>
  </form>`,

  importJson: () => html`${top(true)}<form class="pad" data-form="import-json">
    ${head('Import a keystore file', 'The encrypted JSON file of one account.', 'addWallet')}
    <div class="card field-group">
      ${keyfileField('importJson')}
      <div><label for="kp">Password of the file</label><input id="kp" name="password" type="password" autocomplete="off" required></div>
<div><label for="kpn">Name <span class="muted">(optional)</span></label><input id="kpn" name="name" maxlength="32" autocomplete="off" spellcheck="false" placeholder="For example Savings"></div>
      <p class="small muted">Not the password of this wallet. The file and its password are not kept.</p>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="addWallet" type="button">Back</button><button class="btn" type="submit">Import</button></div>
  </form>`,

  approvals: () => html`${top(true)}<div class="pad">
    ${head('Permissions', 'Contracts allowed to move your tokens. Remove the ones you no longer use.')}
    <div class="card list" id="approvals">${view.approvals ? (view.approvals.list.length ? joinHtml(view.approvals.list.map((p, i) => html`<div class="item">${avatar(p.symbol || p.name)}<span class="grow"><span>${p.kind === 'all' ? html`All NFTs in ${esc(p.name)}` : html`${p.unlimited ? 'Unlimited ' : html`${esc(units(p.allowance, p.decimals))} `}${esc(p.symbol)}`}</span><span class="small muted mono">spender ${esc(short(p.spender))}</span></span><button class="link danger" data-act="revoke" data-index="${i}" type="button"${busy ? ' disabled' : ''}>${view.revoke && view.revoke.index === i ? `Revoke, fee at most ${esc(feeText(view.revoke.maxFee))} ${esc(st.network.symbol)}` : 'Revoke'}</button></div>`), '') : empty('shield', 'No contract can move your tokens on this network.')) : html`<div class="skeleton"></div><div class="skeleton"></div>`}</div>
    ${view.approvals && !view.approvals.scanned ? html`<p class="small muted">The chain could not be searched fully: this list shows permissions given through this wallet.</p>` : ''}
    <p class="small muted">Revoking sends a transaction and costs a small fee.</p>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,

  // The quantum vault (both OysBio networks, a trial on Mainnet): a vault contract whose only key is a hash-based one-time
  // signature (Winternitz over keccak256), made from the recovery phrase. Every transfer is signed by the next key, and the
  // selected account pays the network fee. core/quantum.js and the quantum actions of the background.
  quantum: () => {
    const q = view.qinfo;
    const title = 'Quantum vault';
    // the network names the rest of the popup uses (0.10.15); the vault works on the network it was read on
    const netNm = (key) => ((st.networks || []).find((n) => n.key === key) || {}).name || key;
    if (!q) return html`${top(true)}<div class="pad">${head(title, 'Hash-based one-time keys')}<div class="skeleton tall"></div>${noteHtml()}<div class="spacer"></div></div>`;
    if (!q.available) {
      return html`${top(true)}<div class="pad">
        ${head(title, 'Hash-based one-time keys')}
        <div class="card">${empty('hash', html`The quantum vault runs on OysBio Chain only, not on ${esc(q.networkName)}.`)}</div>
        <p class="small muted">Switch takes you to ${esc(netNm('mainnet'))} (Mainnet), where the vault is a trial and uses real OYS. ${esc(netNm('testnet'))} has it too: choose it in the network list.</p>
        ${noteHtml()}
        <div class="spacer"></div>
        <div class="row">${backBtn()}<button class="btn" data-act="qswitch" type="button">Switch to ${esc(netNm('mainnet'))}</button></div>
      </div>`;
    }
    if (q.noPhrase) {
      return html`${top(true)}<div class="pad">
        ${head(title, 'Hash-based one-time keys')}
        <div class="card">${empty('words', 'The vault is made from a recovery phrase. This wallet has imported keys only: add or import a recovery phrase first.')}</div>
        ${noteHtml()}
        <div class="spacer"></div>
        <div class="row">${backBtn()}<button class="btn" data-act="go" data-view="addWallet" type="button">Add a recovery phrase</button></div>
      </div>`;
    }
    const payer = st.accounts[st.selected];
    if (!q.deployed) {
      return html`${top(true)}<div class="pad">
        ${head(title, html`From ${esc(q.wallet)} · ${esc(q.networkName)}${q.trial ? ' · Trial' : ''}`)}
        <ul class="facts">
          <li>${ic('hash')}<div><b>Keys built from hashes</b><span>Winternitz over keccak256: no elliptic curve to break.</span></div></li>
          <li>${ic('key')}<div><b>A new key for every transfer</b><span>Each one names the next. A used key never signs again.</span></div></li>
          <li>${ic('words')}<div><b>From your recovery phrase</b><span>Same words, same vault. Nothing new to write down.</span></div></li>
        </ul>
        <dl class="card kv flat"><dt>Vault address</dt><dd><span class="mono">${esc(short(q.address))}</span> <span class="small muted">${esc(`${q.networkName} only`)}</span></dd><dt>Fee, at most</dt><dd>${esc(feeText(plain(BigInt(q.fee), 18)))} ${esc(q.symbol)}</dd><dt>Paid by</dt><dd>${esc(payer.name)} <span class="mono">${esc(short(q.payer))}</span></dd></dl>
        ${q.enough ? '' : html`<div class="note bad">${esc(payer.name)} has no ${esc(q.symbol)} for the fee.${q.testnet ? ' Get test coins from the faucet first.' : ''}</div>`}
        <p class="small muted">${q.trial ? 'Trial on Mainnet. ' : ''}The vault's source code is published (OysBioQuantumVault.sol). It has been audited internally; an external audit will be commissioned once funding is available. Your vault may show as unverified on the explorer.</p>
        ${noteHtml()}
        <div class="spacer"></div>
        <div class="row">${backBtn()}<button class="btn" data-act="qcreate" type="button"${busy || !q.enough ? ' disabled' : ''}>Create vault</button></div>
      </div>`;
    }
    // the keys as a strip: the used ones, the one that signs next (lime: live), and the ones after it
    const used = Math.min(q.nonce, 6);
    const strip = html`<div class="qkeys" aria-label="Key ${q.nonce} signs the next transfer; ${q.nonce} used">${q.nonce > used ? html`<span class="qmore">…</span>` : ''}${Array.from({ length: used }, () => html`<i class="used"></i>`)}<i class="now">#${esc(q.nonce)}</i><i></i><i></i><i></i></div>`;
    const p = q.pending;
    const pendingText = p ? (p.token ? `${units(p.token.amount, p.token.decimals)} ${p.token.symbol} to ${short(p.token.to)}` : `${units(p.value)} ${q.symbol} to ${short(p.to)}${p.call ? ' (contract call)' : ''}`) : '';
    return html`${top(true)}<div class="pad">
      ${head(title, html`From ${esc(q.wallet)} · ${esc(q.networkName)}${q.trial ? ' · Trial' : ''}`)}
      <section class="card qcard">
        <div class="qtop"><span class="qmark">${ic('hash')}</span><span class="grow"><b>Vault</b><button class="qaddr" data-act="copy" data-text="${esc(q.address)}" data-done="${esc(`Copied · ${q.networkName} only`)}" type="button" title="${esc(`Copy the vault address: it works on ${q.networkName} only. Coins sent to it on any other network are lost.`)}">${esc(short(q.address))}${ic('copy')}</button></span><span class="tag">${q.trial ? 'Trial' : 'Internal audit'}</span></div>
        <div class="qbal"><span id="qbal">${esc(units(q.balance, 18, 4))}</span><small>${esc(q.symbol)}</small></div>
        ${q.tokens && q.tokens.length ? html`<p class="small muted qtok">${joinHtml(q.tokens.slice(0, 3).map((t) => html`${esc(units(t.balance, t.decimals, 4))} ${esc(t.symbol)}`), ' · ')}${q.tokens.length > 3 ? ` · +${q.tokens.length - 3}` : ''}</p>` : ''}
        <div class="qkeyrow">${strip}<span class="small muted">${q.nonce === 0 ? 'No key used yet' : `${q.nonce} key${q.nonce === 1 ? '' : 's'} used`}</span></div>
      </section>
      ${(q.others || []).length ? html`<div class="note warn">These words also have a vault made by an earlier wallet version: ${joinHtml(q.others.map((a) => html`<span class="mono">${esc(short(a))}</span>`), ', ')}. It is not lost: its keys still come from your words.</div>` : ''}
      ${q.keyOk ? '' : html`<div class="note bad">The key on chain is not key #${esc(q.nonce)} of ${esc(q.wallet)}. Nothing can be signed from this browser.</div>`}
      ${p ? html`<div class="note warn qwait"><b>A signed transfer is waiting.</b> ${esc(pendingText)}. Key #${esc(q.nonce)} has signed it${p.found ? ' (from another browser or device)' : ''}, so it must be sent before any other transfer.<button class="btn lime" data-act="qresend" type="button"${busy ? ' disabled' : ''}>Send it now</button></div>` : ''}
      ${q.spent ? html`<div class="note bad">Key #${esc(q.nonce)} has signed in this browser before, and that record is gone. It will not sign again: send its transfer from the browser that signed it.</div>` : ''}
      <div class="actions three">
        <button class="action" data-act="qsend" type="button"${p || q.spent || !q.keyOk ? ' disabled' : ''}><span class="fi">${ic('send')}</span>Send</button>
        <button class="action" data-act="qfund" type="button"><span class="fi">${ic('receive')}</span>Add ${esc(q.symbol)}</button>
        ${q.explorer ? html`<a class="action" href="${esc(httpUrl(`${q.explorer}/address/${q.address}`))}" target="_blank" rel="noreferrer"><span class="fi">${ic('globe')}</span>Explorer</a>` : ''}
      </div>
      <p class="small muted">Fees are paid by ${esc(payer.name)} <span class="mono">${esc(short(q.payer))}</span>, which has no power over the vault. Use the vault from one browser at a time. Its address works on ${esc(q.networkName)} only: coins sent to it on another network are lost.</p>
      ${noteHtml()}
      <div class="spacer"></div>
    </div>`;
  },

  quantumSend: () => {
    const q = view.qinfo;
    if (!q || !q.deployed) return screens.quantum();
    const qq = view.qquote;
    const opts = joinHtml([html`<option value=""${!view.asset ? ' selected' : ''}>${esc(q.symbol)} · ${esc(units(q.balance))}</option>`, ...(q.tokens || []).map((t) => html`<option value="${esc(t.address)}"${same(view.asset, t.address) ? ' selected' : ''}>${esc(t.symbol)} · ${esc(units(t.balance, t.decimals))}</option>`)], '');
    const payer = st.accounts[st.selected];
    return html`${top(true)}<form class="pad" data-form="qsend">
      ${head('Send from the vault', qq ? html`Key #${esc(qq.key)} signs it once: it can be resent, never changed.` : html`Key #${esc(q.nonce)} signs this transfer`, 'quantum')}
      <div class="card field-group">
        <div><label for="qas">Asset in the vault</label><select id="qas" class="field" name="asset" data-change="qasset">${opts}</select></div>
        <div><label for="to">${nmOn() ? 'To (name or 0x address)' : 'To (0x address)'}</label><input id="to" name="to" autocomplete="off" spellcheck="false" required value="${esc(view.to || '')}"><div id="to-who">${whoHtml(view.to, true)}</div></div>
        <div><label for="am">Amount</label><div class="with-chip"><input id="am" name="amount" inputmode="decimal" autocomplete="off" required value="${esc(view.amount || '')}"><button class="chip" data-act="qmax" type="button">Max</button></div></div>
      </div>
      ${qq ? html`<dl class="card kv"><dt>Signed by</dt><dd>Key #${esc(qq.key)} · next #${esc(qq.key + 1)}</dd><dt>Fee, at most</dt><dd>${esc(feeText(qq.maxFee))} ${esc(q.symbol)}</dd><dt>Paid by</dt><dd>${esc(payer.name)} · ${esc(trim(qq.payerBalance))} ${esc(q.symbol)}</dd></dl>
        ${qq.enough ? '' : html`<div class="note bad">${esc(payer.name)} has not enough ${esc(q.symbol)} for the fee.</div>`}
        ${qq.customRpc ? html`<div class="note warn">This network uses your own RPC, not the built-in one. The check that key #${esc(String(qq.key))} has not signed elsewhere trusts that RPC.</div>` : ''}
        ${qq.fresh ? html`<div class="note warn">This browser has not signed for this vault before. If another browser or device signed a vault transfer that never arrived, send that one from there first: a one-time key must never sign two different transfers.</div>` : ''}` : ''}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="quantum" type="button">Cancel</button><button class="btn" type="submit"${busy || (qq && !qq.enough) ? ' disabled' : ''}>${qq ? 'Sign and send' : 'Review'}</button></div>
    </form>`;
  },

  // ---- Private transactions (0.8.0, Testnet): the private balance, sending it to one wallet or many, adding,
  // withdrawing and the history. Everything read here stays in this window's memory and goes when the wallet locks. ----
  private: () => {
    const a = st.accounts[st.selected];
    const gate = privateGate();
    if (gate) return gate;
    const d = priv.data;
    const sym = esc(st.network.symbol);
    const w = d.waitingOrder;
    const off = d.state !== 'open';
    const stop = off || (w && !w.expired);
    const out = d.open.reduce((t, o) => t + BigInt(o.left), 0n);
    return html`${top(true)}<div class="pad ppad">
      ${head('Private', html`${esc(a.name)} · off the chain`)}
      <section class="card pcard">
        <button class="prefresh" data-act="prefresh" type="button" aria-label="Read the private balance again" title="Read again">${ic('refresh')}</button>
        <div class="pbal"><span id="pbal" title="${esc(formatAmount(d.balance))} ${sym}">${esc(units(d.balance, 18, 4))}</span><small>${sym}</small></div>
        ${d.listProblem ? html`<p class="small pline bad">${ic('alert')}${esc(d.listProblem)}</p>` : d.listed ? html`<p class="small pline">${ic('check')}Validators signed ${esc(units(d.listed.amount, 18, 4))} ${sym}, ${esc(ago(d.listed.at * 1000))}</p>` : html`<p class="small pline">Signed within 10 minutes.</p>`}
        ${out > 0n ? html`<p class="small pline">${ic('clock')}On its way out: ${esc(units(out, 18, 4))} ${sym}</p>` : ''}
      </section>
      <div class="actions three">
        <button class="action" data-act="go" data-view="privateSend" type="button"${stop || d.balance === '0' ? ' disabled' : ''}><span class="fi">${ic('send')}</span>Send</button>
        <button class="action" data-act="go" data-view="privateAdd" type="button"${off ? ' disabled' : ''}><span class="fi">${ic('plus')}</span>Add</button>
        <button class="action" data-act="go" data-view="privateWithdraw" type="button"${stop || d.balance === '0' ? ' disabled' : ''}><span class="fi">${ic('receive')}</span>Withdraw</button>
      </div>
      ${d.state === 'paused' ? html`<div class="note warn">Paused. Your balance is safe.</div>` : d.state === 'waiting' ? html`<div class="note warn">Cannot send right now. Try again soon.</div>` : d.state === 'stopped' ? html`<div class="note warn">Stopped for a check. Your balance is kept.</div>` : ''}
      ${w ? html`<div class="note warn pwait"><b>${w.state === 'unconfirmed' ? 'Not confirmed.' : 'Not confirmed yet.'}</b> ${actionHtml(w.action, true)}. ${w.expired ? 'Expired: check the history.' : 'Do not send it again.'}<button class="btn lime" data-act="pagain" type="button">Check again</button></div>` : ''}
      ${noteHtml()}
      <section class="card list phist" id="phist">${privateHistoryHtml()}</section>
    </div>`;
  },

  privateSend: () => {
    const gate = privateGate();
    if (gate) return gate;
    const f = view.form || (view.form = { mode: 'one', to: '', amount: '', rows: [{ to: '', amount: '' }, { to: '', amount: '' }], list: '', same: '' });
    const tabBtn = (m, t) => html`<button type="button" role="tab" data-act="pmode" data-mode="${m}" aria-selected="${f.mode === m}">${t}</button>`;
    const body = f.mode === 'one' ? html`<div class="card field-group">
        <div><label for="to">To (0x address)</label><input id="to" name="to" class="mono pto" autocomplete="off" spellcheck="false" value="${esc(f.to)}"></div>
        <div><label for="am">Amount in ${esc(st.network.symbol)}</label><div class="with-chip"><input id="am" name="amount" inputmode="decimal" autocomplete="off" value="${esc(f.amount)}"><button class="chip" data-act="pmax" type="button">Max</button></div></div>
      </div>`
      : f.mode === 'rows' ? html`<div class="card prows">
        <div class="prow phead"><span>Address</span><span>Amount</span><span></span></div>
        <div class="prow-list" id="prow-list">${f.rows.map((r, i) => html`<div class="prow"><input name="to" class="mono" autocomplete="off" spellcheck="false" aria-label="Address ${i + 1}" placeholder="0x…" value="${esc(r.to)}"><input name="amount" inputmode="decimal" autocomplete="off" aria-label="Amount ${i + 1}" placeholder="0.0" value="${esc(r.amount)}"><button class="px" data-act="prow-del" data-index="${i}" type="button" aria-label="Remove row ${i + 1}"${f.rows.length < 2 ? ' disabled' : ''}>${ic('close')}</button></div>`)}</div>
        <button class="link padd" data-act="prow-add" type="button">+ Add a wallet</button>
      </div>`
        : html`<div class="card field-group">
        <div><label for="pl">One line for each wallet: address, amount</label><textarea id="pl" name="list" class="mono plist-in" autocomplete="off" spellcheck="false" placeholder="0x1563…5508, 12.5&#10;0x5CbD…07FB, 3">${esc(f.list)}</textarea></div>
        <div class="psame"><label for="ps">Amount for lines with only an address</label><input id="ps" name="same" inputmode="decimal" autocomplete="off" placeholder="optional" value="${esc(f.same)}"></div>
      </div>`;
    return html`${top(true)}<form class="pad" data-form="psend">
      ${head('Send privately', html`Available: ${esc(units(priv.data.balance, 18, 6))} ${esc(st.network.symbol)}`, 'private')}
      <div class="tabs ptabs" role="tablist" aria-label="Recipients">${tabBtn('one', 'One wallet')}${tabBtn('rows', 'Several')}${tabBtn('list', 'Paste a list')}</div>
      ${body}
      <div id="psum">${privateSumHtml()}</div>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="private" type="button">Cancel</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>Review</button></div>
    </form>`;
  },

  // what is signed, in words: every recipient with its whole address, every amount without rounding
  privateReview: () => {
    const p = view.plan;
    const a = st.accounts[st.selected];
    const sym = esc(st.network.symbol);
    const out = p.kind === 'withdraw';
    const n = p.recipients.length;
    return html`${top(true)}<div class="pad">
      <div class="head"><button class="pill back" data-act="pback" type="button" aria-label="Back">${ic('back')}</button><div><h1>${out ? 'Withdraw' : 'Send privately'}</h1><p class="muted">From ${esc(a.name)} · ${esc(short(p.from))}</p></div></div>
      <section class="card prev${note ? ' brief' : ''}">
        <div class="pbal">${esc(formatAmount(p.total))}<small>${sym}</small></div>
        <p class="small muted center">${out ? 'out of the private balance, to' : n === 1 ? 'to one wallet' : `in total, to ${n} wallets`}</p>
        ${recipientsHtml(p.recipients, n === 1)}
      </section>
      <dl class="card kv pkv">
        <dt>${out ? 'Fee' : 'Network fee'}</dt><dd>${out ? html`${esc(formatAmount(p.fee))} ${sym}` : 'None'}</dd>
        <dt>Left after</dt><dd>${esc(formatAmount(p.after))} ${sym}</dd>
      </dl>
      ${n > 2 ? '' : html`<p class="small muted pfine">${out ? 'Public transaction, about a minute.' : PRIVACY}</p>`}
      <div class="note warn">This cannot be undone.</div>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="pback" type="button"${busy ? ' disabled' : ''}>Back</button><button class="btn" data-act="psign" type="button"${busy ? ' disabled' : ''}>${busy ? 'Waiting for the validators…' : out ? 'Sign and withdraw' : 'Sign and send'}</button></div>
    </div>`;
  },

  // the outcome: "sent" only with a receipt that enough validators signed
  // the network's answer to a send was lost, or its receipt has not come (0.10.27): what is known, and no way to send from here
  unsure: () => {
    const u = view.unsure, x = (netOf(u.network) || {}).explorer;
    return html`${top(false)}<div class="pad pdone">
      <div class="pmark">${ic('clock')}</div>
      <h1>${esc(u.title || 'This may have been sent')}</h1>
      <div class="note warn" id="unsure" role="alert">${esc(u.text)}</div>
      <dl class="card kv pkv"><dt>Transaction</dt><dd class="mono">${x ? html`<a href="${esc(httpUrl(`${x}/tx/${u.hash}`))}" target="_blank" rel="noreferrer">${esc(short(u.hash))}</a>` : esc(short(u.hash))}</dd></dl>
      <div class="spacer"></div>
      <div class="row"><button class="btn" data-act="unsure-done" type="button">${approveMode ? 'Close' : 'See Activity'}</button></div>
    </div>`;
  },
  privateDone: () => {
    const d = view.done;
    const out = /^Withdraw /.test(d.action || '');
    const good = d.state === 'final';
    const bad = d.state === 'unconfirmed';
    return html`${top(false)}<div class="pad pdone">
      <div class="pmark ${good ? 'good' : bad ? 'bad' : ''}">${ic(good ? 'check' : bad ? 'alert' : 'clock')}</div>
      <h1>${good ? (out ? 'Withdrawal accepted' : 'Sent privately') : bad ? 'Not confirmed' : 'Not confirmed yet'}</h1>
      <p class="center pact">${actionHtml(d.action)}</p>
      <dl class="card kv pkv">
        <dt>Receipt</dt><dd>${good ? 'Signed and checked' : bad ? esc(d.problem || 'The receipt is not valid.') : 'Not signed yet'}</dd>
        <dt>Order</dt><dd class="mono">${esc(String(d.order || '').slice(0, 18))}…</dd>
      </dl>
      ${good ? html`<p class="small muted center">${out ? 'Arrives in about a minute, in public.' : PRIVACY}</p>`
        : bad ? html`<div class="note bad">Not proven. Treat as not sent; do not sign again.</div>`
          : html`<div class="note warn">Handed over. Do not sign it again.</div>`}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row">${good ? '' : html`<button class="btn" data-act="pagain" type="button"${busy ? ' disabled' : ''}>${busy ? 'Asking…' : 'Check again'}</button>`}<button class="btn${good ? '' : ' ghost'}" data-act="pdone" type="button">${approveMode ? 'Close' : 'Done'}</button></div>
    </div>`;
  },

  privateEntry: () => {
    const e = view.entry;
    const t = entryText(e);
    const sym = esc(st.network.symbol);
    const list = e.recipients && e.recipients.length ? e.recipients : null;
    const other = e.kind === 'received' ? e.from : e.to;
    return html`${top(true)}<div class="pad">
      ${head(t.title, e.at ? esc(new Date(e.at * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })) : 'No date', 'private')}
      <section class="card prev">
        <div class="pbal">${e.amount ? html`${t.sign}${esc(formatAmount(e.amount))}` : '?'}<small>${sym}</small></div>
        ${list ? recipientsHtml(list.map(([x, v]) => [x, v]), list.length === 1) : other ? html`<p class="small muted center">${e.kind === 'received' ? 'from' : 'to'}</p><p class="mono pone">${esc(other)}</p>` : ''}
      </section>
      <dl class="card kv pkv">
        <dt>Receipt</dt><dd>${e.verified ? 'signed' : html`<span class="bad">${esc(e.problem)}</span>`}</dd>
        ${e.fee ? html`<dt>Fee</dt><dd>${esc(formatAmount(e.fee))} ${sym}</dd>` : ''}
        ${e.order ? html`<dt>Order</dt><dd class="mono">${esc(e.order.slice(0, 18))}…</dd>` : ''}
        ${e.tx ? html`<dt>On the chain</dt><dd><a class="mono" href="${esc(httpUrl(`${st.network.explorer}/tx/${e.tx}`))}" target="_blank" rel="noreferrer">${esc(short(e.tx))}</a></dd>` : ''}
      </dl>
      <p class="small muted pfine">${e.tx ? 'Public transaction.' : 'Only sender and receiver can read it.'}</p>
      ${noteHtml()}
      <div class="spacer"></div><button class="btn ghost" data-act="go" data-view="private" type="button">Back</button>
    </div>`;
  },

  privateAdd: () => {
    const gate = privateGate();
    if (gate) return gate;
    const q = view.quote;
    const sym = esc(st.network.symbol);
    return html`${top(true)}<form class="pad" data-form="padd">
      ${head('Add to private balance', 'From this account', 'private')}
      <div class="card field-group">
        <div><label for="am">Amount in ${sym}</label><div class="with-chip"><input id="am" name="amount" inputmode="decimal" autocomplete="off" required value="${esc(view.amount || '')}"><button class="chip" data-act="pmax" type="button">Max</button></div>
        <p class="small muted am-hint" id="am-hint" aria-live="polite">${esc(view.hint || '')}</p>
        <p class="small muted padd-min" id="padd-min">${esc(addMinimum())}</p></div>
      </div>
      ${q ? html`<dl class="card kv"><dt>Goes to</dt><dd>the private vault <span class="mono">${esc(short(PRIVATE_VAULT))}</span></dd><dt>Fee, at most</dt><dd>${esc(feeText(q.maxFee))} ${sym}</dd><dt>Counts after</dt><dd>20 blocks, about a minute</dd></dl>${q.enough ? '' : html`<div class="note bad">Not enough ${sym} for the amount plus the fee.</div>`}` : ''}
      <p class="small muted pfine">Adding is public.</p>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="private" type="button">Cancel</button><button class="btn" type="submit"${busy || (q && !q.enough) ? ' disabled' : ''}>${q ? 'Add now' : 'Review'}</button></div>
    </form>`;
  },

  privateWithdraw: () => {
    const gate = privateGate();
    if (gate) return gate;
    const f = view.form || (view.form = { kind: 'withdraw', to: st.accounts[st.selected].address, amount: '' });
    const sym = esc(st.network.symbol);
    return html`${top(true)}<form class="pad" data-form="pwithdraw">
      ${head('Withdraw', html`Available: ${esc(units(priv.data.balance, 18, 6))} ${sym}`, 'private')}
      <div class="card field-group">
        <div><label for="to">To (0x address)</label><input id="to" name="to" class="mono pto" autocomplete="off" spellcheck="false" required value="${esc(f.to)}"></div>
        <div><label for="am">Amount in ${sym}</label><div class="with-chip"><input id="am" name="amount" inputmode="decimal" autocomplete="off" required value="${esc(f.amount)}"><button class="chip" data-act="pmax" type="button">Max</button></div></div>
        <p class="small muted">Fee: ${esc(formatAmount(PRIVATE_LIMITS.withdrawFee))} ${sym}</p>
      </div>
      <p class="small muted pfine">Public. Not to an exchange address.</p>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="private" type="button">Cancel</button><button class="btn" type="submit"${busy ? ' disabled' : ''}>Review</button></div>
    </form>`;
  },

  // ---- Email (0.10.21, popup-mail.js): every message kept, and one message as plain text ----
  mail: () => mailUi.listScreen(),
  mailMsg: () => mailUi.messageScreen(),

  // ---- what came in, and whether the wallet looks (0.10.0) ----
  inbox: () => html`${top(true)}<div class="pad">
    ${head('Notifications')}
    <section class="card list inbox-list" id="inbox-list">${inboxListHtml()}</section>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row">${backBtn()}<button class="btn ghost" data-act="inbox-clear" type="button"${inbox && inbox.list.length ? '' : ' disabled'}>Clear the list</button></div>
  </div>`,
  alerts: () => {
    const set = (inbox && inbox.settings) || { watch: true, desktop: false };
    return html`${top(true)}<div class="pad">
    ${head('Notifications', 'New messages, email and private transfers', 'settings')}
    <label class="ntoggle"><span class="grow"><b>Check for new items</b><span class="small muted">Every minute</span></span><input id="al-watch" type="checkbox" role="switch" data-change="alert-watch"${set.watch ? ' checked' : ''}><i aria-hidden="true"></i></label>
    <label class="ntoggle"><span class="grow"><b>New email</b><span class="small muted">For accounts whose Email tab was opened</span></span><input id="al-mail" type="checkbox" role="switch" data-change="alert-mail"${set.mail !== false ? ' checked' : ''}${set.watch ? '' : ' disabled'}><i aria-hidden="true"></i></label>
    <label class="ntoggle"><span class="grow"><b>Sync with OysBio Mail</b><span class="small muted">Read, starred and deleted email match email.oys.bio</span></span><input id="al-sync" type="checkbox" role="switch" data-change="alert-sync"${set.sync !== false ? ' checked' : ''}><i aria-hidden="true"></i></label>
    <label class="ntoggle"><span class="grow"><b>Desktop alerts</b><span class="small muted">Never shows message text, sender or subject</span></span><input id="al-desk" type="checkbox" role="switch" data-change="alert-desktop"${set.desktop ? ' checked' : ''}${set.watch ? '' : ' disabled'}><i aria-hidden="true"></i></label>
    <p class="small muted">Keys never leave this browser.</p>
    ${noteHtml()}
    <div class="spacer"></div>
    <div class="row"><button class="btn ghost" data-act="go" data-view="settings" type="button">Back</button><button class="btn" data-act="go" data-view="inbox" type="button">Open the list</button></div>
  </div>`;
  },
  settings: () => html`${top(true)}<div class="pad">
    ${head('Settings')}
    <div class="card set">
      <div class="set-row"><label for="al">Lock automatically after</label><select id="al" class="field" data-change="autolock">${st.autoLockChoices.map((m) => html`<option value="${m}"${m === st.autoLock ? ' selected' : ''}>${m < 60 ? m + (m === 1 ? ' minute' : ' minutes') : m / 60 + (m === 60 ? ' hour' : ' hours')}</option>`)}</select></div>
      <p class="small muted" id="locktimer">The wallet also locks when the browser closes.</p>
      <div class="set-row"><label for="cur">Show values in</label><select id="cur" class="field" data-change="fiat">${MARKET.fiats.map((f) => html`<option value="${esc(f.code)}"${f.code === st.fiat ? ' selected' : ''}>${esc(f.code.toUpperCase())} · ${esc(f.name)}</option>`)}</select></div>
    </div>
    <div class="card nav-set tiles">
    <button class="nav-row" data-act="go" data-view="accounts" type="button"><span class="fi">${ic('user')}</span><span class="grow"><b>Accounts</b></span></button>
    <button class="nav-row" data-act="go" data-view="networks" type="button"><span class="fi">${ic('globe')}</span><span class="grow"><b>Networks</b></span></button>
    <button class="nav-row" data-act="go" data-view="addToken" type="button"><span class="fi">${ic('coins')}</span><span class="grow"><b>Tokens</b></span></button>
    <button class="nav-row" data-act="go" data-view="approvals" type="button"><span class="fi">${ic('shield')}</span><span class="grow"><b>Permissions</b></span></button>
    <button class="nav-row" data-act="go" data-view="phrase" type="button"><span class="fi">${ic('key')}</span><span class="grow"><b>Recovery phrase</b></span></button>
    <button class="nav-row" data-act="go" data-view="password" type="button"><span class="fi">${ic('lock')}</span><span class="grow"><b>Password</b></span></button>
    <button class="nav-row" data-act="go" data-view="sites" type="button"><span class="fi">${ic('link')}</span><span class="grow"><b>Connected sites</b></span></button>
    <button class="nav-row" data-act="go" data-view="alerts" type="button"><span class="fi">${ic('bell')}</span><span class="grow"><b>Notifications</b></span></button>
    <button class="nav-row" data-act="private-page" type="button"><span class="fi">${ic('veil')}</span><span class="grow"><b>Private</b></span></button>
    <button class="nav-row" data-act="chat-page" type="button"><span class="fi">${ic('chat')}</span><span class="grow"><b>Chat</b></span></button>
    <button class="nav-row" data-act="go" data-view="quantum" type="button"><span class="fi">${ic('hash')}</span><span class="grow"><b>Quantum vault</b></span></button>
    ${pqShown() ? html`<button class="nav-row" data-act="go" data-view="pqHybrid" type="button" id="pq-settings" title="${esc(pqL.view === 'hybrid' ? pqL.label + ': change the post-quantum key' : pqL.detail)}"><span class="fi">${ic('shield')}</span><span class="grow"><b>${pqL.view === 'hybrid' ? 'Two keys' : 'Hybrid account'}</b></span></button>` : ''}
    <button class="nav-row" data-act="go" data-view="about" type="button"><span class="fi">${ic('file')}</span><span class="grow"><b>About</b></span></button>
    </div>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,
  phrase: () => html`${top(true)}<div class="pad">
    ${head(`Recovery phrase${(st.wallets || []).length > 1 ? 's' : ''}`, 'Write it down; never type it into a site.', 'settings')}
    ${view.revealed ? html`${[...(view.mnemonic ? [{ name: 'Wallet 1', mnemonic: view.mnemonic }] : []), ...(view.phrases || [])].map((p) => html`<div class="card"><h2>${esc(p.name)} · recovery phrase</h2>${words(p.mnemonic)}</div>`)}<div class="note warn">Anyone who sees these words can take your coins.</div><button class="btn ghost" data-act="hide-phrase" type="button">Hide</button>` : !(st.wallets || []).length ? '' : html`
    <form class="card field-group" data-form="reveal">
      <h2>Show the recovery phrase${(st.wallets || []).length > 1 ? 's' : ''}</h2>
      <div><label for="pw">Password</label><input id="pw" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn ghost" type="submit">Show</button>
    </form>`}
    ${(st.wallets || []).length ? '' : html`<p class="small muted">This wallet has no recovery phrase; it holds imported keys only.</p>`}
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,
  password: () => html`${top(true)}<div class="pad">
    ${head('Password', 'It unlocks this browser only.', 'settings')}
    <form class="card field-group" data-form="change-password">
      <h2>Change the password</h2>
      <div><label for="cp1">Current password</label><input id="cp1" name="current" type="password" autocomplete="current-password" required></div>
      <div><label for="cp2">New password (at least 8 characters)</label><input id="cp2" name="next" type="password" autocomplete="new-password" required minlength="8"></div>
      <div><label for="cp3">Repeat the new password</label><input id="cp3" name="again" type="password" autocomplete="new-password" required></div>
      <button class="btn ghost" type="submit">Change password</button>
    </form>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,
  sites: () => html`${top(true)}<div class="pad">
    ${head('Connected sites', 'Sites that may see your address and ask to sign.', 'settings')}
    <div class="card list">${st.sites.length ? joinHtml(st.sites.map((o) => html`<div class="item"><span class="fi">${ic('globe')}</span><span class="grow"><span>${esc(o.replace(/^https?:\/\//, ''))}</span></span><button class="link" data-act="disconnect" data-origin="${esc(o)}" type="button">Disconnect</button></div>`), '') : html`<p class="small muted">No site is connected.</p>`}</div>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,
  about: () => html`${top(true)}<div class="pad">
    ${head('About', html`OysBio Wallet ${esc(st.version)}`, 'settings')}
    <div class="card"><p class="small muted">Keys never leave this browser.</p><p class="small muted">Market prices from ${esc(MARKET.source)}, through the OysBio explorer; only the list of coins is asked for, never your address.</p><p class="small muted">The Email tab reads mail from OysBio Chain. With Sync with OysBio Mail on (Settings, Notifications), it sends the account's address and a signed request to email.oys.bio, at most about once a minute, to match read, starred and deleted email.</p><p class="small"><a href="https://oys.bio/wallet-privacy.html" target="_blank" rel="noreferrer">Privacy policy</a></p></div>
    <div class="card"><button class="link danger" data-act="go" data-view="reset" type="button">Erase this wallet…</button></div>
    ${noteHtml()}
    <div class="spacer"></div>
  </div>`,

  // ---- hybrid signatures (section 8.9 of docs/hybrid-pq-accounts.md; shown only when the gate is open) ----
  pqHybrid: () => {
    const q = view.pq;
    const title = 'Hybrid signatures';
    const a = st.accounts[st.selected];
    const shell = (inner, buttons = backBtn()) => html`${top(true)}<div class="pad">${head(title, html`${esc(a.name)} · <span class="mono">${esc(short(a.address))}</span>`, 'settings')}${inner}${noteHtml()}<div class="spacer"></div><div class="row">${buttons}</div></div>`;
    if (!q) return shell(html`<div class="skeleton tall"></div>`);
    if (q.view === 'hidden') return shell(html`<div class="card">${empty('shield', 'Hybrid signatures are not active on this network.')}</div>`);
    if (q.view === 'imported' || q.view === 'closed' || q.view === 'service') return shell(html`<div class="note warn" id="pq-notice">${esc(q.text)}</div>`);
    if (q.view === 'hybrid') {
      return shell(html`<div class="card"><p id="pq-label"><b>${esc(q.label)}</b> <span class="small muted">${esc(q.detail)}</span></p><p class="small muted" id="pq-status">${esc(q.status)}</p></div>${q.closed ? html`<div class="note warn" id="pq-closed">${esc(q.closed)}</div>` : ''}${q.rotateProblem ? html`<div class="note bad">${esc(q.rotateProblem)}</div>` : ''}`,
        html`${backBtn()}${q.rotate ? html`<button class="btn" data-act="go" data-view="pqRotate" type="button" title="Change the post-quantum key">Change key</button>` : ''}`);
    }
    const t = q.enrol;
    const ready = !!(view.pqChecks && view.pqChecks[0] && view.pqChecks[1] && q.enough);
    // one screen, no scrolling: the points that matter most at once (the first point is also the second box to tick),
    // every point in full and the whole fee text under "Read all", in a box that scrolls on its own
    const KEY = [1, 4, 7].filter((i) => t.bullets[i]);
    const cut = t.fee.indexOf(' (');
    return html`${top(true)}<div class="pad">
      ${head(title, html`${esc(a.name)} · <span class="mono">${esc(short(a.address))}</span>`, 'settings')}
      <div class="card pq-enrol" title="${esc(t.title)}"><p class="pq-intro">${esc(t.intro)}</p><p class="pq-before"><b>${esc(t.before)}</b></p><ul class="pq-list pq-key">${KEY.map((i) => html`<li><b>${esc(t.bullets[i][0])}</b></li>`)}</ul>
      <details class="small muted pq-more" id="pq-more"${view.pqMore ? ' open' : ''}><summary><span>Fees, approvals, Safes, private balances</span><u class="pq-open">Read all</u><u class="pq-close">Show less</u></summary><div class="pq-all"><ul class="pq-list">${t.bullets.map(([b, r]) => html`<li><b>${esc(b)}</b> ${esc(r)}</li>`)}</ul><p id="pq-fee-full">${esc(t.fee)}</p></div></details>
      <div class="pq-checks">${t.checks.map((c, i) => html`<label class="ntoggle"><span class="grow">${esc(c)}</span><input type="checkbox" data-change="pq-check" data-index="${i}"${view.pqChecks && view.pqChecks[i] ? ' checked' : ''}><i aria-hidden="true"></i></label>`)}</div></div>
      <p class="small muted" id="pq-fee">${esc(cut > 0 ? t.fee.slice(0, cut) : t.fee)}${q.enough ? '' : ' (balance too low)'}</p>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="settings" type="button">${esc(t.no)}</button><button class="btn" data-act="pq-enrol" type="button"${ready && !busy ? '' : ' disabled'}>${esc(t.yes)}</button></div>
    </div>`;
  },
  pqRotate: () => {
    const q = view.pq;
    const a = st.accounts[st.selected];
    if (!q || !q.rotate) return html`${top(true)}<div class="pad">${head('Change the post-quantum key', '', 'pqHybrid')}${q ? html`<div class="note bad">${esc(q.rotateProblem || 'This address does not use hybrid signatures.')}</div>` : html`<div class="skeleton tall"></div>`}${noteHtml()}<div class="spacer"></div></div>`;
    const t = q.rotate;
    return html`${top(true)}<div class="pad">
      ${head(esc(t.title), html`${esc(a.name)} · <span class="mono">${esc(short(a.address))}</span>`, 'pqHybrid')}
      <div class="card"><p>${esc(t.body)}</p></div>
      <p class="small muted" id="pq-fee">${esc(t.fee)}${q.enough ? '' : ' (balance too low)'}</p>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="pqHybrid" type="button">${esc(t.no)}</button><button class="btn" data-act="pq-rotate" type="button"${q.enough && !busy ? '' : ' disabled'}>${esc(t.yes)}</button></div>
    </div>`;
  },
  // "Move vault balance into account": after the enrolment, only on the user's click; the vault's own review and fee bound
  pqMove: () => {
    const m = view.pqm;
    const a = st.accounts[st.selected];
    const sym = st.network.symbol;
    return html`${top(true)}<div class="pad">
      ${head('Move vault balance into account', html`${esc(a.name)} · <span class="mono">${esc(short(a.address))}</span>`, 'home')}
      ${m ? html`<dl class="card kv" id="pq-move-review"><dt>From</dt><dd>Quantum vault <span class="mono">${esc(short(m.vault))}</span></dd><dt>To</dt><dd>This account</dd><dt>Amount</dt><dd>${esc(coinsOf(m.amount, sym))}</dd><dt>Network fee</dt><dd>at most ${esc(coinsOf(m.maxFee, sym))}</dd></dl>
      <p class="small muted">The vault signs with its next one-time key. Its coins then sit in this account, which uses hybrid signatures.${m.enough === false ? html` <b>Not enough coins in this account for the network fee.</b>` : ''}</p>` : (note ? '' : html`<div class="skeleton tall"></div>`)}
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn ghost" data-act="go" data-view="home" type="button">Cancel</button><button class="btn lime" data-act="pq-move" type="button"${m && m.enough !== false && !busy ? '' : ' disabled'}>Move to account</button></div>
    </div>`;
  },

  approve: () => {
    const p = st.pending[0];
    const a = st.accounts[st.selected];
    const more = st.pending.length > 1 ? html`<p class="small muted center">${st.pending.length - 1} more request(s) waiting.</p>` : '';
    // a transaction or token request belongs to the network the site asked on: it is shown with that network, and if the wallet
    // has moved to another one since, it can only be rejected. The on-chain Safe approval of a hybrid account is bound the same
    // way in the background (resolve), so it says so here too
    const bound = p.kind === 'tx' || p.kind === 'watch' || p.kind === 'private' || p.kind === 'pqSafe';
    const rn = (bound && st.networks.find((x) => x.key === p.payload.network)) || st.network;
    const moved = bound && p.payload.network !== st.network.key;
    const movedNote = moved ? html`<div class="note bad" id="moved">The wallet is now on ${esc(st.network.name)}, but this request was made on ${esc(rn.name)}. It cannot be confirmed here: reject it and ask again from the site.</div>` : '';
    let title, body, yes = 'Approve', buttons = null;
    if (p.kind === 'pqRefused') {
      const t = p.payload.text;
      title = t.title;
      body = html`<div class="card"><p id="pq-refused">${esc(t.body)}</p><p class="small muted">${esc(t.hint)}</p></div>`;
      buttons = html`<button class="btn" data-act="resolve" data-id="${esc(p.id)}" data-approve="0" type="button"${busy ? ' disabled' : ''}>${esc(t.close)}</button>`;
    } else if (p.kind === 'pqSafe') {
      const t = p.payload.text;
      title = t ? t.title : 'Approve this Safe transaction on chain';
      body = t ? html`<div class="card"><p id="pq-safe">${esc(t.body)}</p></div><dl class="card kv"><dt>Network</dt><dd id="pq-safe-net">${esc(rn.name)}</dd><dt>Safe</dt><dd class="mono">${esc(p.payload.safe)}</dd><dt>Transaction hash</dt><dd class="mono">${esc(short(p.payload.safeTxHash))}</dd></dl>${p.payload.shown ? html`<pre class="msg" id="pq-safe-tx">${esc(JSON.stringify(p.payload.shown, null, 2))}</pre>${String(p.payload.shown.operation) === '1' ? html`<div class="note bad">This Safe transaction is a delegate call: it runs other code with the full power of the Safe. Approve it only if you know exactly why.</div>` : ''}` : ''}` : html`<div class="note bad">The network fee of the on-chain approval could not be estimated. Nothing was signed: ask again from the site.</div>`;
      if (t) { feeShown = { id: p.id, maxFee: p.payload.fee }; yes = t.yes; }
      buttons = html`<button class="btn ghost" data-act="resolve" data-id="${esc(p.id)}" data-approve="0" type="button"${busy ? ' disabled' : ''}>${esc(t ? t.no : 'Cancel')}</button>${t ? html`<button class="btn" data-act="resolve" data-id="${esc(p.id)}" data-approve="1" data-hold="1" type="button" disabled>${esc(yes)}</button>` : ''}`;
    } else if (p.kind === 'connect') {
      title = 'Connect to this site?';
      body = html`<div class="card"><p>The site will see the address of <b>${esc(a.name)}</b> (<span class="mono">${esc(short(a.address))}</span>) and can ask you to sign.</p><p class="small muted">It cannot move anything without your approval.</p></div>`;
      yes = 'Connect';
    } else if (p.kind === 'watch') {
      const t = p.payload.token;
      title = 'Add this token?';
      body = html`<div class="card list"><div class="item">${avatar(t.symbol)}<span class="grow"><span>${esc(t.symbol)}</span><span class="small muted">${esc(t.name)}</span></span></div></div><dl class="card kv"><dt>Contract</dt><dd class="mono">${esc(t.address)}</dd><dt>Decimals</dt><dd>${esc(t.decimals)}</dd></dl><div class="note warn">Anyone can create a token with any name. Add it only if you trust this site.</div>`;
      yes = 'Add token';
    } else if (p.kind === 'addChain') {
      const n = p.payload.network;
      title = 'Add this network?';
      body = html`<dl class="card kv"><dt>Network</dt><dd>${esc(n.name)}</dd><dt>Chain ID</dt><dd>${esc(n.id)}</dd><dt>RPC</dt><dd class="mono">${esc(n.rpc)}</dd><dt>Coin</dt><dd>${esc(n.symbol)}</dd>${n.explorer ? html`<dt>Explorer</dt><dd class="mono">${esc(n.explorer)}</dd>` : ''}</dl><div class="note warn">The wallet asks this RPC for its chain ID first. Your address is sent to the RPC when you use the network: add it only if you trust this site.</div>`;
      yes = 'Add and switch';
    } else if (p.kind === 'switchChain') {
      // a site that is not connected asks to move the wallet to a network it already knows (0.7.1)
      const to = st.networks.find((x) => x.key === p.payload.network) || { name: p.payload.network, symbol: '' };
      title = 'Switch network?';
      body = html`<dl class="card kv"><dt>From</dt><dd>${esc(st.network.name)}</dd><dt>To</dt><dd>${esc(to.name)}</dd>${to.id ? html`<dt>Chain ID</dt><dd>${esc(to.id)}</dd>` : ''}${to.symbol ? html`<dt>Coin</dt><dd>${esc(to.symbol)}</dd>` : ''}</dl><p class="muted small">This site is not connected: it does not see your address, and switching shares nothing with it.</p>`;
      yes = 'Switch network';
    } else if (p.kind === 'private') {
      // the wallet signs and sends this itself; the site gets neither the balance nor the reason of a refusal
      const list = p.payload.recipients;
      const total = list.reduce((t, [, v]) => t + BigInt(v), 0n);
      const sym = esc(rn.symbol);
      title = 'Send this privately?';
      body = html`<section class="card prev"><div class="pbal">${esc(formatAmount(total))}<small>${sym}</small></div><p class="small muted center">${list.length === 1 ? 'to one wallet' : `in total, to ${list.length} wallets`}, no network fee</p>${recipientsHtml(list, list.length === 1)}</section><dl class="card kv pkv"><dt>From</dt><dd>${esc(a.name)}, private balance</dd><dt>Left after</dt><dd id="pafter">…</dd></dl><div class="note warn">This cannot be undone. Not on the chain, but this site knows the recipients and the amounts.</div>`;
      yes = busy ? 'Waiting for the validators…' : 'Sign and send';
    } else if (p.kind === 'sign' && p.payload.shielded) {
      // the key text of version 2: its signature can spend the private balance (core/private-guard.js; app.oys.bio only)
      title = 'Open your private balance on this site?';
      body = html`<div class="card"><p>This page gets the keys of the private balance ${p.payload.chainId === 69797 ? 'on OysBio Chain, with real coins,' : 'on the OysBio Testnet (version 2)'} of <b>${esc(a.name)}</b> (<span class="mono">${esc(short(a.address))}</span>).</p><p class="small muted">Whoever has this signature can spend that balance. OysBio Wallet gives it to app.oys.bio only.</p></div><div class="note warn">Continue only if you opened ${esc(p.origin.replace(/^https?:\/\//, ''))} yourself.</div>`;
      yes = 'Open the balance';
    } else if (p.kind === 'sign' && p.payload.claim) {
      // the text that takes the version 1 balance back to the same address (core/private-guard.js; app.oys.bio only)
      title = 'Take back your version 1 balance?';
      body = html`<div class="card"><p>The whole version 1 balance of <b>${esc(a.name)}</b> (<span class="mono">${esc(short(a.address))}</span>) goes back to this same address on the OysBio Testnet.</p><p class="small muted">This withdrawal is public: everybody sees the address and the amount. The site shows the amount afterwards. It cannot be undone.</p></div><dl class="card kv"><dt>Valid until</dt><dd>${esc(new Date(p.payload.claim.until * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</dd></dl><div class="note warn">Continue only if you opened ${esc(p.origin.replace(/^https?:\/\//, ''))} yourself.</div>`;
      yes = 'Sign';
    } else if (p.kind === 'sign' && p.payload.history) {
      title = 'Open your private history on this site?';
      body = html`<div class="card"><p>This page gets the key that reads the private balance and every private transaction of <b>${esc(a.name)}</b> (<span class="mono">${esc(short(a.address))}</span>).</p><p class="small muted">It cannot spend anything with it. OysBio Wallet shows the same history itself: open Private in the wallet.</p></div><div class="note warn">Continue only if you opened ${esc(p.origin.replace(/^https?:\/\//, ''))} yourself.</div>`;
      yes = 'Open the history';
    } else if (p.kind === 'typed' && p.payload.priv) {
      const v = p.payload.priv, on = st.networks.find((x) => Number(x.id) === v.chainId) || rn; // the network that stands in the order, not the one the wallet is on
      const sym = esc(on.symbol);
      if (v.kind === 'address') {
        title = 'Register your private address?';
        body = html`<div class="card"><p>Others can then pay <b>${esc(a.name)}</b> privately on ${esc(on.name)}, to the keys that this site made from your signature.</p><p class="small muted">It pays nothing and opens nothing. Only app.oys.bio may ask for it.</p></div>`;
      } else if (v.kind === 'balance') {
        // the key request of the privacy pools (core/private-guard.js; app.oys.bio only, the exact fields)
        title = 'Unlock your private balance on this site?';
        body = html`<div class="card"><p>This page gets the keys of the privacy pool balance of <b>${esc(a.name)}</b> (<span class="mono">${esc(short(a.address))}</span>) on ${esc(on.name)}.</p><p class="small muted">Whoever holds this signature can spend that balance. The wallet signs it only for app.oys.bio.</p></div><div class="note warn">Continue only if you opened ${esc(p.origin.replace(/^https?:\/\//, ''))} yourself.</div>`;
      } else if (v.kind === 'key') {
        title = 'Register the key of your private history?';
        body = html`<div class="card"><p>New private transactions of <b>${esc(a.name)}</b> will be encrypted to the history key of this account, so that you can read them.</p><p class="small muted">The wallet checks that it is the key of this account. It pays nothing.</p></div>`;
      } else {
        const n = v.recipients ? v.recipients.length : v.count;
        title = v.kind === 'withdraw' ? 'Sign this private withdrawal?' : 'Sign this private send?';
        body = html`<section class="card prev"><div class="pbal">${esc(formatAmount(v.total))}<small>${sym}</small></div><p class="small muted center">${v.kind === 'withdraw' ? 'out of the private vault, to' : n === 1 ? 'to one wallet' : html`in total, to ${esc(n)} wallets`}</p>${v.recipients ? recipientsHtml(v.recipients, n === 1) : ''}</section><dl class="card kv pkv"><dt>Network</dt><dd>${esc(on.name)}</dd><dt>From</dt><dd>${esc(a.name)}, ${v.kind === 'withdraw' ? 'what waits under its address' : 'private balance'}</dd><dt>Fee</dt><dd>${v.fee ? html`${esc(formatAmount(v.fee))} ${sym}` : 'None'}</dd></dl>${v.recipients ? '' : html`<div class="note bad">This site did not send the list of recipients, only its fingerprint: the wallet cannot show who is paid. Compare the list on the page before you sign.</div>`}<div class="note warn">With this signature the site can carry it out within 15 minutes. It cannot be undone.</div>`;
      }
      yes = 'Sign';
    } else if (p.kind === 'sign') {
      title = 'Sign this message?';
      const hash = /^0x[0-9a-fA-F]{64}$/.test(p.payload.data) && (p.payload.text == null || !/^[\x09\x0a\x0d\x20-\x7e]*$/.test(p.payload.text)); // a hash that happens to decode (U+FFFD counts as text) is still a hash
      const si = p.payload.signIn;
      body = html`${si ? html`<div class="note bad" id="signin-warn">This text signs in to <b>${esc(si.named)}</b>, but <b>${esc(si.asks)}</b> asks for it. Whoever gets this signature can be signed in there as you. Reject it unless you know both sites.</div>` : ''}<dl class="card kv"><dt>Account</dt><dd>${esc(a.name)} <span class="mono">${esc(short(a.address))}</span></dd></dl><pre class="msg">${esc(p.payload.text != null ? p.payload.text : p.payload.data)}</pre>${p.payload.hidden ? html`<div class="note warn">This message contains invisible characters that change how text reads (shown above as [U+…]). Do not sign it unless you know why they are there.</div>` : ''}${hash ? html`<div class="note bad">This is a 32-byte value, not readable text. It may be the hash of an order or a transaction: signing it can approve something you cannot see here.</div>` : ''}<p class="muted small">Signing costs nothing. Only sign messages you understand.</p>`;
      yes = si ? 'Sign anyway' : 'Sign';
    } else if (p.kind === 'typed') {
      const t = p.payload.typed;
      title = 'Sign this data?';
      const gives = permitHtml(t); // what it gives away stands first
      const cid = t.domain && t.domain.chainId != null ? Number(t.domain.chainId) : null;
      const cnet = cid != null ? st.networks.find((x) => Number(x.id) === cid) : null;
      body = html`${gives}<dl class="card kv"><dt>Account</dt><dd>${esc(a.name)} <span class="mono">${esc(short(a.address))}</span></dd><dt>Type</dt><dd>${esc(t.primaryType)}</dd><dt>App</dt><dd>${esc(p.payload.name || (t.domain && t.domain.name) || '—')}</dd><dt>Chain</dt><dd>${cid != null ? esc(cnet ? cnet.name : 'Chain ' + cid) : 'Not named: this signature may count on every network'}</dd>${t.domain && t.domain.verifyingContract ? html`<dt>Contract</dt><dd class="mono">${esc(t.domain.verifyingContract)}</dd>` : ''}</dl><pre class="msg">${esc(JSON.stringify(p.payload.shown || t.message, null, 2))}</pre>${p.payload.left && p.payload.left.length ? html`<div class="note warn">This site added ${p.payload.left.length} field${p.payload.left.length === 1 ? '' : 's'} that the signature does not cover: ${esc(p.payload.left.join(', ').slice(0, 200))}. They are not shown above.</div>` : ''}${p.payload.hidden ? html`<div class="note warn">This data contains invisible characters (shown above as [U+…]). Do not sign it unless you know why they are there.</div>` : ''}<div class="note warn">A signature like this can authorise a contract to act for you. Sign only if you trust this site.</div>`;
      yes = 'Sign';
    } else {
      const t = p.payload.tx || {};
      const value = t.value ? units(BigInt(t.value).toString()) : '0';
      const hasData = (t.data || t.input || '0x') !== '0x';
      title = hasData ? 'Approve this contract call?' : 'Send this payment?';
      const known = describeHtml(p.payload.what);
      body = html`<div id="describe">${known}</div><dl class="card kv"><dt>Network</dt><dd>${esc(rn.name)}</dd><dt>From</dt><dd class="mono">${esc(short(a.address))}</dd><dt>To</dt><dd class="mono">${esc(t.to || 'New contract')}</dd><dt>Amount</dt><dd>${esc(value)} ${esc(rn.symbol)}</dd>${hasData ? html`<dt>Data</dt><dd><details class="calldata"><summary class="mono">${esc(String(t.data || t.input).slice(0, 10))}, ${esc((String(t.data || t.input).length - 2) / 2)} bytes</summary><pre class="msg">${esc(String(t.data || t.input))}</pre></details></dd>` : ''}<dt>Fee, at most</dt><dd id="fee">…</dd></dl>${same(t.to, PRIVATE_VAULT) || (PRIVATE_NETWORKS[69797]?.vault && same(t.to, PRIVATE_NETWORKS[69797].vault)) ? html`<div class="note ok">This adds the amount to the private balance of this account. The payment itself is visible on the chain.</div>` : ''}${hasData && !known ? html`<div class="note warn" id="callwarn">This calls a contract in a way the wallet does not know. Continue only if you trust this site.</div>` : ''}`;
      yes = 'Confirm';
    }
    return html`${top(false)}<div class="pad">
      <div class="head"><div><p class="muted small">Request from</p><div class="origin"><span class="fi">${ic('globe')}</span>${esc(p.origin.replace(/^https?:\/\//, ''))}</div></div></div>
      <h1 class="ask">${title}</h1>${movedNote}${body}${noteHtml()}${more}
      <div class="spacer"></div>
      <div class="row">${buttons || html`<button class="btn ghost" data-act="resolve" data-id="${esc(p.id)}" data-approve="0" type="button"${busy ? ' disabled' : ''}>Reject</button><button class="btn" data-act="resolve" data-id="${esc(p.id)}" data-approve="1" data-hold="1" type="button" disabled>${yes}</button>`}</div>
    </div>`;
  },
};

// ---- private transactions: what the screens share (0.8.0) ----
// the two smallest amounts, in the app's words: less than the first lies in the vault and belongs to nobody; the second is
// for an address that has no private balance yet (only the service knows which ones those are)
const addMinimum = () => `Minimum ${formatAmount(PRIVATE_LIMITS.minDeposit)} ${st.network.symbol}. Less is lost.`;
const firstMinimum = () => `First payment to a new address: min ${formatAmount(PRIVATE_LIMITS.firstAmount)} ${st.network.symbol}.`;
const PRIVACY = 'Not on the chain. Only you two can read it.';
// as many history rows as fit under the card without scrolling: one less for a withdrawal on its way, two for a notice
const privateRows = () => {
  const d = priv.data || {};
  return Math.max(1, 4 - ((d.open || []).length ? 1 : 0) - (d.waitingOrder || (d.state && d.state !== 'open') || note ? 2 : 0));
};
let priv = { key: '', data: null, err: '', loading: false, hist: null, hloading: false, herr: '', page: 0 };
const privReset = () => { priv = { key: '', data: null, err: '', loading: false, hist: null, hloading: false, herr: '', page: 0 }; };
const privArgs = () => ({ network: 'testnet', from: st.accounts[st.selected].address });
const actionHtml = (t, brief) => html`${String(t || '').replace(/ OYS\b/g, ` ${st.network.symbol}`).split(/(0x[0-9a-fA-F]{40})/).map((s, i) => (i % 2 ? html`<span class="mono paddr">${brief ? short(s) : s}</span>` : s))}`;
const isPrivate = (name) => /^private/.test(name || '');

// the whole address and the exact amount of every recipient; a long list scrolls inside its card
function recipientsHtml(list, single) {
  if (single) return html`<p class="mono pone">${esc(list[0][0])}</p>`;
  return html`<ol class="plist" tabindex="0" aria-label="${list.length} recipients">${list.map(([to, v], i) => html`<li><span class="pn">${i + 1}</span><span class="grow"><b>${esc(formatAmount(v))} ${esc(st.network.symbol)}</b><span class="mono">${esc(to)}</span></span></li>`)}</ol>`;
}
// everything that stands between the user and the private balance: another network, an account without a key, a
// service that does not answer, the first use of an account
function privateGate() {
  const a = st.accounts[st.selected];
  const page = (body, buttons) => html`${top(true)}<div class="pad">${head('Private transactions')}${body}${noteHtml()}<div class="spacer"></div><div class="row">${buttons}</div></div>`;
  if (st.network.key !== 'testnet') return page(html`<div class="card">${empty('veil', 'Private transfers have their own page.')}</div>`, html`${backBtn()}<button class="btn" data-act="private-page" type="button">Open the page</button>`);
  if (priv.err) return page(html`<div class="card">${empty('alert', esc(priv.err))}</div>`, html`${backBtn()}<button class="btn" data-act="prefresh" type="button">Try again</button>`);
  const d = priv.data;
  if (!d) return html`${top(true)}<div class="pad">${head('Private', html`${esc(a.name)} · off the chain`)}<div class="card"><div class="skeleton tall"></div></div><div class="card"><div class="skeleton"></div><div class="skeleton"></div></div><div class="spacer"></div></div>`;
  // version 2 is open: the screens of version 1 would only offer what nobody takes in any more
  if (d.ended) {
    return html`${top(true)}<div class="pad">
      ${head('Private transactions')}
      <ul class="facts" id="private-ended">
        <li>${ic('clock')}<div><b>Version 1 has ended</b><span>Use the new page.</span></div></li>
        <li>${ic('coins')}<div><b>Every balance was moved</b><span>Only its own address can take it.</span></div></li>
      </ul>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row">${backBtn()}<button class="btn" id="private-v2" data-act="private-page" type="button">Open the page</button></div>
    </div>`;
  }
  if (d.keyless) return page(html`<div class="card">${empty('key', esc(d.keyless))}</div>`, html`${backBtn()}<button class="btn" data-act="go" data-view="accounts" type="button">Choose an account</button>`);
  if (d.needKey) {
    return html`${top(true)}<div class="pad">
      ${head('Private transactions', html`${esc(a.name)} · OysBio Testnet`)}
      <ul class="facts">
        <li>${ic('veil')}<div><b>Off the chain</b><span>Only sender and receiver can read it.</span></div></li>
        <li>${ic('shield')}<div><b>Adding and withdrawing are public</b><span>Sending is not.</span></div></li>
      </ul>
      ${noteHtml()}
      <div class="spacer"></div>
      <div class="row">${backBtn()}<button class="btn" data-act="popen" type="button"${busy ? ' disabled' : ''}>${busy ? 'Opening…' : 'Open my balance'}</button></div>
    </div>`;
  }
  return '';
}
function entryText(e) {
  const n = e.recipients ? e.recipients.length : 0;
  const who = e.recipients && n === 1 ? short(e.recipients[0][0]) : '';
  if (e.kind === 'sent') return { icon: 'send', title: n > 1 ? `Sent to ${n} wallets` : 'Sent', sub: who ? `to ${who}` : '', sign: '-' };
  if (e.kind === 'received') return { icon: 'receive', title: 'Received', sub: e.from ? `from ${short(e.from)}` : '', sign: '+', plus: true };
  if (e.kind === 'added') return { icon: 'plus', title: 'Added', sub: 'from the chain', sign: '+', plus: true };
  if (e.kind === 'withdrawal') return { icon: 'receive', title: 'Withdrawal', sub: who ? `to ${who}` : '', sign: '-' };
  if (e.kind === 'paid') return { icon: 'check', title: 'Paid out', sub: e.to ? `to ${short(e.to)}` : '', sign: '' };
  if (e.kind === 'opening') return { icon: 'coins', title: 'Carried over', sub: 'from before', sign: '+', plus: true };
  return { icon: 'alert', title: 'Entry not readable', sub: '', sign: '' };
}
function privateHistoryHtml() {
  const h = priv.hist;
  const from = priv.page * privateRows();
  const more = h && (h.items.length > from + privateRows() || h.next !== null);
  const pager = h && (priv.page > 0 || more) ? html`<span class="ppager"><button data-act="ppage" data-to="-1" type="button" aria-label="Newer"${priv.page > 0 ? '' : ' disabled'}>${ic('back')}</button><span>${priv.page + 1}</span><button data-act="ppage" data-to="1" type="button" aria-label="Older"${more ? '' : ' disabled'}>${ic('next')}</button></span>` : '';
  const headRow = html`<div class="phist-head"><h2>History</h2>${pager}</div>`;
  if (priv.herr) return html`${headRow}<p class="small muted center pnone">${esc(priv.herr)} <button class="link" data-act="phist" type="button">Try again</button></p>`;
  if (!h) return html`${headRow}<div class="skeleton"></div><div class="skeleton"></div>`;
  if (!h.items.length) return html`${headRow}<p class="small muted center pnone">Nothing yet.</p>`;
  return html`${headRow}${h.items.slice(from, from + privateRows()).map((e, i) => {
    const t = entryText(e);
    const when = e.at ? ago(e.at * 1000) : '';
    return html`<button class="item as-btn prow-h" data-act="pentry" data-index="${from + i}" type="button"><span class="fi${e.verified ? (t.plus ? ' in' : '') : ' failed'}">${ic(e.verified ? t.icon : 'alert')}</span><span class="grow"><span>${esc(t.title)}</span><span class="small muted">${e.verified ? esc([t.sub, when].filter(Boolean).join(' · ')) : 'Receipt not confirmed'}</span></span><span class="amount${t.plus ? ' plus' : ''}">${e.amount ? html`${t.sign}${esc(units(e.amount, 18, 4))}` : '?'}</span></button>`;
  })}`;
}
const paintHistory = () => { const el = document.getElementById('phist'); if (el) setHTML(el, privateHistoryHtml()); };
function loadHistory(before) {
  if (priv.hloading) return;
  priv.hloading = true;
  priv.herr = '';
  const mine = priv;
  call('privateHistory', { ...privArgs(), ...(before != null ? { before } : {}) }).then((h) => {
    if (mine !== priv) return;
    priv.hist = { items: [...(before != null && priv.hist ? priv.hist.items : []), ...h.items], next: h.next };
  }).catch((e) => { if (mine === priv) priv.herr = e.message; }).finally(() => { if (mine === priv) { priv.hloading = false; paintHistory(); } });
}
// reads the private balance for the screen that needs it; the answer of another account or network is dropped
function loadPrivate() {
  const key = `${st.network.key}:${st.accounts[st.selected].address}`;
  if (priv.key !== key) { privReset(); priv.key = key; }
  if (st.network.key !== 'testnet' || priv.loading || priv.err) return;
  if (!priv.data) {
    priv.loading = true;
    const mine = priv;
    call('privateState', privArgs()).then((d) => { if (mine === priv) priv.data = d; }).catch((e) => { if (mine === priv) priv.err = e.message; }).finally(() => {
      if (mine !== priv) return;
      priv.loading = false;
      if (isPrivate(view.name) && !busy) render();
    });
  } else if (view.name === 'private' && !priv.data.ended && !priv.data.needKey && !priv.data.keyless && !priv.hist && !priv.herr) loadHistory();
}
// the send form as it stands: what is typed, read into view.form
function privateKeep(f) {
  if (!f || !view.form) return;
  const d = new FormData(f);
  const v = (k) => String(d.get(k) ?? '');
  if (view.form.mode === 'rows') view.form.rows = d.getAll('to').map((to, i) => ({ to: String(to), amount: String(d.getAll('amount')[i] ?? '') }));
  else if (view.form.mode === 'list') { view.form.list = v('list'); view.form.same = v('same'); } else { view.form.to = v('to'); view.form.amount = v('amount'); }
}
// the recipients of the form: every line with its problem, the good ones counted and added up
function privateLines() {
  const f = view.form;
  const self = st.accounts[st.selected].address;
  if (f.mode === 'one') {
    const amount = parseAmount(f.amount);
    const problem = recipientProblem(f.to, { self }) || amountProblem(amount);
    return { lines: f.to.trim() || f.amount.trim() ? [{ row: 1, address: f.to.trim(), amount, problem }] : [], good: problem ? 0 : 1, total: problem ? 0n : amount, tooMany: false };
  }
  // a row is a line of the list; a comma in an amount is refused as it is there
  const text = f.mode === 'list' ? f.list : f.rows.map((r) => (r.to.trim() || r.amount.trim() ? `${r.to.trim() || '-'} ${r.amount.trim()}` : '')).join('\n');
  return parseRecipients(text, { self, ...(f.mode === 'list' && f.same.trim() ? { same: f.same } : {}) });
}
function privateSumHtml() {
  const r = privateLines();
  if (!r.lines.length) return html`<p class="small muted psum-none">${view.form.mode === 'one' ? 'One signature, no network fee.' : `Up to ${PRIVATE_LIMITS.maxRecipients} wallets with one signature, no network fee. All are paid, or none. Each one sees only its own amount.`}</p>`;
  const bad = r.lines.filter((l) => l.problem);
  const over = priv.data && r.total > BigInt(priv.data.balance);
  const sym = esc(st.network.symbol);
  if (view.form.mode === 'one' && bad.length) return '';
  // below the first amount: fine for an address that has a private balance already, refused for one that has none
  const small = !note && r.lines.some((l) => !l.problem && l.amount < PRIVATE_LIMITS.firstAmount); // a refusal says it already
  return html`<div class="psum${bad.length || r.tooMany || over ? ' off' : ''}"><span><b>${r.good}</b> ${r.good === 1 ? 'wallet' : 'wallets'}</span><span><b>${esc(formatAmount(r.total))}</b> ${sym}</span></div>
    ${r.tooMany ? html`<p class="small bad psum-bad">At most ${PRIVATE_LIMITS.maxRecipients} wallets in one send: this list has ${r.lines.length}.</p>` : bad.length ? html`<p class="small bad psum-bad">${joinHtml(bad.slice(0, 2).map((l) => html`${view.form.mode === 'rows' ? 'Row' : 'Line'} ${l.row}: ${esc(l.problem)}`), html`<br>`)}${bad.length > 2 ? html`<br>and ${bad.length - 2} more` : ''}</p>` : over ? html`<p class="small bad psum-bad">More than your private balance.</p>` : small ? html`<p class="small muted psum-first">${esc(firstMinimum())}</p>` : ''}`;
}

// what a signature gives away, in words (core/permits.js)
function permitHtml(t) {
  const { lines, more } = permitLines(t);
  return lines.length ? html`<div class="note bad permits">${lines.length > 1 ? html`<b>${lines.length + more} permissions in one signature:</b><br>` : ''}${joinHtml(lines, html`<br>`)}${more ? html`<br><b>and ${more} more: read the data below, or reject.</b>` : ''}</div>` : '';
}

function brBalHtml(bal) {
  if (bal && bal.balance != null) return html`Balance ${esc(units(bal.balance, bal.decimals, 6))} ${esc(bal.symbol)} on ${esc(bal.network)} · <button class="link" data-act="bmax" type="button">Max</button>`;
  return view.balErr ? esc(view.balErr) : 'Balance …';
}
function brJobsHtml(jobs) {
  if (!jobs || !jobs.length) return '';
  return html`<div class="card list br-jobs"><h2>Transfers</h2>${jobs.slice(0, 3).map((j) => html`<div class="item"><span class="grow"><span>${esc(units(j.amount, j.fromDecimals, 6))} ${esc(j.fromSymbol)} → ${esc(j.toChain)}</span><span class="small muted">${esc(BR_NAMES[j.router] || j.router)}${j.mode === 'private' ? ', private' : ''} · ${j.trackUrl ? html`<a href="${esc(httpUrl(j.trackUrl))}" target="_blank" rel="noreferrer">follow</a>` : j.explorer ? html`<a href="${esc(httpUrl(`${j.explorer}/tx/${j.hash}`))}" target="_blank" rel="noreferrer">transaction</a>` : ''}</span></span><span class="tag${j.state === 'done' ? ' lime' : ''}">${esc(j.label || j.state)}</span></div>`)}</div>`;
}
function brKey() { return `${view.mode || 'standard'}:${view.from}:${view.to}:${view.amount}`; }
function brRoutesHtml(routes, to) {
  if (!routes.length) return html`<div class="note warn">No route for this pair right now.</div>`;
  const usable = routes.filter((r) => !r.error && !r.tooCostly);
  const pick = view.pick && usable.some((r) => r.router === view.pick) ? view.pick : (usable.find((r) => r.best) || usable[0] || {}).router;
  return html`<div class="card list br-routes" role="radiogroup" aria-label="Routes">${routes.map((r) => {
    const off = !!(r.error || r.tooCostly);
    return html`<label class="item br-route${off ? ' off' : ''}${r.router === pick ? ' on' : ''}" data-router="${esc(r.router)}"><input type="radio" name="route" value="${esc(r.router)}"${r.router === pick ? ' checked' : ''}${off ? ' disabled' : ''}>
      <span class="grow"><span>${esc(BR_NAMES[r.router] || r.router)}${r.best ? html` <span class="tag lime">Best price</span>` : ''}${r.fastest ? html` <span class="tag">Fastest</span>` : ''}</span>
      <span class="small muted">${r.error ? html`No route: ${esc(String(r.error).slice(0, 70))}` : html`Cost ${esc(brUsd(r.totalUsd))}${r.costPct != null ? ` (${(r.costPct * 100).toFixed(2)}%)` : ''} · ${esc(brTime(r.timeSec))}${r.tooCostly ? ' · too costly at this amount' : ''}`}</span></span>
      ${r.error ? '' : html`<span class="amount">${esc(units(r.amountOut, to ? to.decimals : 18, 6))}</span>`}</label>`;
  })}</div>${usable.length ? '' : html`<div class="note warn">At this amount every route costs more than 5%: the fees there are mostly fixed. Send more.</div>`}`;
}
async function brBalance() {
  const id = view.from;
  view.balErr = '';
  try {
    const r = await call('bridgeBalance', { from: id });
    if (view.name === 'bridge' && view.from === id) { view.bal = { ...r, for: id }; const el = document.getElementById('br-bal'); if (el) setHTML(el, brBalHtml(view.bal)); }
  } catch (e) {
    if (view.name === 'bridge' && view.from === id) { view.balErr = `Balance not readable: ${(e.message || '').slice(0, 60)}`; const el = document.getElementById('br-bal'); if (el) setHTML(el, brBalHtml(null)); }
  }
}
function describeHtml(d) {
  if (!d) return '';
  // a wallet name moved by a site: the strong warning comes first
  if (d.nameNote) return html`<div class="note bad" data-name-warn><b>Wallet name${d.nameNote.name ? html` ${esc(d.nameNote.name)}` : 's'}.</b> ${esc(d.nameNote.text)}</div>${describeHtml({ ...d, nameNote: null })}`;
  const a = (x) => html`<span class="mono wa">${esc(x)}</span>`;
  const token = d.token ? html`<b>${esc(d.token.symbol)}</b> (token ${a(d.tokenAddress)})` : html`token ${a(d.tokenAddress)}`;
  const much = (v) => (d.token ? html`<b>${esc(units(v, d.token.decimals))}</b> ${esc(d.token.symbol)}` : html`<b>${esc(v)}</b> (smallest units)`);
  const mine = st.accounts[st.selected].address;
  if (d.action === 'transfer') {
    const from = d.from && !same(d.from, mine) ? html`<p class="small">Taken from ${a(d.from)}, with a permission this account has there.</p>` : '';
    return html`<div class="card list"><div class="item">${avatar(d.token ? d.token.symbol : '?')}<span class="grow"><span>${d.nft ? html`Send NFT number ${esc(d.amount)}` : html`Send ${much(d.amount)}`}</span><span class="small muted">to ${a(d.to)}</span><span class="small muted">${d.nft ? 'collection' : 'token'} ${a(d.tokenAddress)}</span></span></div></div>${from}`;
  }
  if (d.action === 'approve' && d.nft) return html`<div class="note warn">This lets ${a(d.spender)} take <b>NFT number ${esc(d.amount)}</b> of the collection ${a(d.tokenAddress)} at any time, until you remove the permission.</div>`;
  if (d.action === 'approve' && d.amount === '0' && !d.more) return html`<div class="note ok">This removes the permission of ${a(d.spender)} for ${token}.</div>`;
  if (d.action === 'approve') return html`<div class="note ${d.unlimited ? 'bad' : 'warn'}">This lets ${a(d.spender)} spend ${d.unlimited ? html`<b>an unlimited amount</b>` : html`${d.more ? 'more: ' : 'up to '}${much(d.amount)}`} of ${d.owner && !same(d.owner, mine) ? html`the tokens of ${a(d.owner)}:` : 'your'} ${token}${d.permit2 && d.until > 0 && d.until < Date.now() / 1000 + 3650 * 86400 ? html` until ${esc(new Date(d.until * 1000).toISOString().slice(0, 16).replace('T', ' '))} UTC` : ' at any time, until you remove the permission'}.</div>`;
  if (d.action === 'approveAll') return d.approved ? html`<div class="note bad">This lets ${a(d.operator)} move <b>every NFT</b> you hold in the collection ${a(d.contract)}.</div>` : html`<div class="note ok">This removes the permission of ${a(d.operator)} for the collection ${a(d.contract)}.</div>`;
  if (d.action === 'nft') return html`<div class="note warn">This sends <b>${d.count === 1 ? html`NFT number ${esc(d.ids[0])}${d.amounts[0] === '1' ? '' : html`, ${esc(d.amounts[0])} of it`}` : html`${esc(d.count)} kinds of NFT`}</b> of the collection ${a(d.contract)}${d.from && !same(d.from, mine) ? html` from ${a(d.from)}` : ''} to ${a(d.to)}.</div>`;
  return '';
}

// the all view (0.10.7): every network read by the background through its own RPC, held only in memory
// one read at a time per key: render() calls this again while the first read is still on its way
let pfAllBusy = '';
function loadAll(force) {
  const key = `all:${st.selected}:${st.accounts[st.selected].address}:${showTest ? 1 : 0}`;
  if (key !== pfAllKey) { pfAll = null; pfAllKey = key; } else if (!force && pfAll) return;
  if (pfAllBusy === key) return;
  pfAllBusy = key;
  const paint = () => {
    if (key !== pfAllKey || !allNow()) return;
    const l = document.getElementById('list');
    if (l) setHTML(l, listHtml());
    const b = document.getElementById('bal');
    if (b) { b.textContent = allBalance(); b.dataset.size = sizeOf(b.textContent); }
    const f = document.getElementById('fiat-slot');
    if (f) setHTML(f, allTotalHtml());
  };
  call('portfolioAll', { test: showTest }).finally(() => { if (pfAllBusy === key) pfAllBusy = ''; }).then((r) => {
    if (key !== pfAllKey) return;
    pfAll = { parts: (r.parts || []).map((p) => ({ net: st.networks.find((n) => n.key === p.key), pf: p.pf || null, vault: p.vault, failed: !!p.failed })).filter((p) => p.net) };
    paint();
  }).catch(() => { if (key === pfAllKey) { pfAll = { parts: [] }; paint(); } });
  call('prices').then((r) => { px = r; paint(); }).catch(() => {});
}

// hybrid signatures: one light read; the line shows only when the background's gate is open
function loadPqLine(key) {
  if (!st.network.oysbio) return;
  call('pqLine').then((r) => { if (key === pfKey) { pqL = { ...r, key }; const q = document.getElementById('pq-slot'); if (q && view.name === 'home') setHTML(q, pqLineHtml()); } }).catch(() => {});
}

async function loadAssets(force) {
  if (allNow()) return loadAll(force);
  const key = `${st.network.key}:${st.selected}:${st.accounts[st.selected].address}`;
  if (key !== pfKey) { pf = null; feed = null; tot = null; pqL = null; splitOpen = false; pfKey = key; } else if (!force && pf && feed) { if (!pqL) loadPqLine(key); watchActivity(key); return; }
  let first = !pf;
  const paint = () => {
    if (key !== pfKey) return;
    const l = document.getElementById('list');
    if (l) setHTML(l, listHtml());
    const b = document.getElementById('bal');
    if (b && coinShown() != null) {
      b.textContent = units(coinShown(), 18, 4); b.dataset.size = sizeOf(b.textContent);
      // the vault became known (or not) after the card was drawn: draw the card once more
      const card = b.closest('.balance');
      if (card && card.classList.contains('tot') !== !!withVault() && view.name === 'home') { render().catch(() => {}); return; }
    }
    const sp = document.getElementById('split-slot');
    if (sp) setHTML(sp, splitHtml());
    // Send opened before the balances were read
    if (first && view.name === 'send' && !view.quote && !busy && document.getElementById('as')) { first = false; sendKeep(); render().catch(() => {}); }
    const f = document.getElementById('fiat-slot');
    if (f) setHTML(f, fiatTotalHtml());
    const c = document.querySelector('[data-tab="nfts"]');
    if (c && pf && pf.nfts.length && !c.querySelector('.count')) appendHTML(c, html` <span class="count">${pf.nfts.length}</span>`, 'beforeend');
  };
  call('portfolio').then((r) => { if (key === pfKey) { pf = r; paint(); } }).catch(() => {});
  // the account and its quantum vault as one OYS figure (0.10.8); without it the account alone is shown
  loadPqLine(key);
  if (st.network.oysbio) call('oysTotal').then((r) => { if (key === pfKey) { tot = { ...r, key }; paint(); } }).catch(() => { if (key === pfKey) { tot = null; paint(); } });
  // prices are the same for every network and account; a failure only leaves the values out
  if (!st.network.testnet) call('prices').then((r) => { px = r; paint(); }).catch(() => {});
  call('activityFeed').then((r) => { if (key === pfKey) { feed = r; paint(); } }).catch(() => { feed = { rows: null }; paint(); }).then(() => { if (key === pfKey) { moved(); watchActivity(key); } });
}

// a light on the ground of the popup when this account sent or received coins (stage.js)
const moved = () => showMovement({ address: st.accounts[st.selected].address, network: st.network.key, sent: st.activity, rows: st.network.oysbio && feed ? feed.rows : [] }).catch(() => {});

// What the wallet sent and the network has not confirmed yet (0.10.20): while the popup shows the account, the background reads
// the receipts (three at a time, core/activity-status.js) every 5 s, at most 12 times after each send or opening; then the alarm
// of the minute goes on. The list and the note of the send say what is known.
let actLooks = 12;
let actWatch = null;
const actPending = () => (st.activity || []).some((t) => activityState(t) === 'pending');
function paintActivity() {
  const l = document.getElementById('list');
  if (l && view.name === 'home' && tab === 'activity' && !allNow()) setHTML(l, listHtml());
}
function watchActivity(key) {
  if (actWatch || !actPending()) return;
  actWatch = (async () => {
    while (actLooks > 0 && key === pfKey && view.name === 'home' && st.unlocked && actPending()) {
      actLooks--;
      const was = new Map((st.activity || []).map((t) => [t.hash, activityState(t)]));
      const want = note && note.hash;
      const r = await call('activityCheck', want ? { hash: want } : {}).catch(() => null);
      if (!r || key !== pfKey) break;
      st.activity = r.activity;
      const done = r.activity.some((t) => was.get(t.hash) === 'pending' && activityState(t) !== 'pending');
      if (want && note && note.hash === want && (r.state === 'confirmed' || r.state === 'failed') && view.name === 'home' && !busy) {
        note = r.state === 'failed'
          ? { kind: 'bad', text: `The transaction failed on the network: only the network fee was paid. Transaction ${short(want)}` }
          : { kind: 'ok', text: `Confirmed. Transaction ${short(want)}` };
        // the balances and the list are read again now that the network took it (or not)
        pf = null; feed = null; tot = null;
        await render().catch(() => {});
      } else {
        // the explorer list (OysBio Chain) is read again once a send is in a block
        if (done && feed && feed.rows) call('activityFeed').then((f) => { if (key === pfKey && f.rows) { feed = f; paintActivity(); moved(); } }).catch(() => {});
        paintActivity();
      }
      if (actPending()) await new Promise((res) => setTimeout(res, 5000));
    }
  })().finally(() => { actWatch = null; });
}

// a request the wallet cannot draw can still be rejected, and never stands in the way of the others (0.9.2)
function approveScreen() {
  const p = st.pending[0];
  let why = 'The wallet cannot read this request, so it cannot be confirmed.';
  if (p.lost) why = 'The wallet was stopped while it carried out this request. It may have been sent: look at your activity before you try again from the site.';
  else {
    try { return screens.approve(); } catch { /* shown as unreadable below */ }
  }
  return html`${top(false)}<div class="pad">
      <div class="head"><div><p class="muted small">Request from</p><div class="origin"><span class="fi">${ic('globe')}</span>${esc(String(p.origin).replace(/^https?:\/\//, ''))}</div></div></div>
      <h1 class="ask">${p.lost ? 'This request was interrupted' : 'This request cannot be read'}</h1><div class="note bad" id="unreadable">${why}</div>${noteHtml()}
      <div class="spacer"></div>
      <div class="row"><button class="btn" data-act="resolve" data-id="${esc(p.id)}" data-approve="0" type="button"${busy ? ' disabled' : ''}>${p.lost ? 'Close' : 'Reject'}</button></div>
    </div>`;
}

async function render() {
  st = await call(approveMode ? 'peek' : 'state'); // an approval window a page opened must not keep the wallet unlocked
  if (!busy) seen = chosen();
  let name = view.name;
  if (!st.hasWallet) name = ['create', 'restore', 'import', 'startKey', 'startJson', 'backup'].includes(name) ? name : 'welcome';
  else if (name === 'backup' && view.mnemonic) name = 'backup';
  else if (!st.unlocked) {
    privReset();
    if (isPrivate(view.name)) view = { name: 'home' };
    name = name === 'reset' ? 'reset' : 'unlock';
  }
  else if (name === 'privateDone' && view.done) name = 'privateDone';
  else if (name === 'unsure' && view.unsure) name = 'unsure';
  else if (st.pending.length) name = 'approve';
  else if (approveMode && !st.pending.length) {
    if ((await call('closing')).stay) return render();
    return window.close();
  }
  else if (!screens[name] || ['welcome', 'create', 'import', 'unlock'].includes(name) || (name === 'privateReview' && !view.plan) || (name === 'privateEntry' && !view.entry) || name === 'privateDone' || name === 'unsure') name = 'home';
  // the scanner only in a tab (the camera prompt closes a popup); a payment result only with its payment
  if (name === 'payScan' && !inTab) name = 'pay';
  if (name === 'payDone' && !view.done) name = 'home';
  if (isPrivate(name) && name !== 'privateDone') loadPrivate();
  app.dataset.screen = name;
  screenNow = name;
  pickSheet = null;
  setHTML(app, name === 'approve' ? approveScreen() : screens[name]());
  // the network picker stays open across a redraw of the screen under it (only where the header has the network)
  if (netSheet && app.querySelector('.net-pill')) appendHTML(app, netSheetHtml(), 'beforeend');
  else netSheet = null;
  if (st.unlocked && ['home', 'send', 'addToken', 'swap'].includes(name)) loadAssets(false);
  if (st.unlocked && ['home', 'inbox', 'alerts', 'mail'].includes(name)) loadInbox();
  mailUi.after(name); // the Email tab and screens: read, poll while the chain is read the first time, forget on lock
  if (st.unlocked && ['home', 'receive', 'accounts', 'send', 'pickName', 'names'].includes(name)) loadNames(false);
  scanHook(name);
  if (name === 'payDone' && view.done.state === 'pending' && !paidWatch.has(view)) { paidWatch.add(view); watchPaid(view); }
  if (name === 'swap' && !view.dex && !view.dexLoading) {
    view.dexLoading = true;
    call('swapInfo').then((d) => {
      if (view.name !== 'swap') return;
      view.dex = d;
      if (d.enabled && view.to == null) {
        const pick = d.tokens.find((t) => t.listed && !t.wrapped && t.address !== 'native');
        view.to = pick ? pick.address : '';
      }
      if (view.from == null) view.from = '';
      render();
    }).catch(fail);
  }
  if (name === 'bridge' && st.network.testnet && !view.pinfo && !view.pinfoLoading) {
    view.pinfoLoading = true;
    call('privateInfo').then((p) => { if (view.name === 'bridge') { view.pinfo = p; render(); } }).catch(fail);
  }
  if (name === 'bridge' && !st.network.testnet && view.binfo && view.bjobs == null && !view.bjobsLoading) {
    view.bjobsLoading = true;
    call('bridgeJobs').then((r) => { if (view.name === 'bridge') { view.bjobs = r.jobs; const el = document.getElementById('br-jobs'); if (el) setHTML(el, brJobsHtml(r.jobs)); } }).catch(() => {});
  }
  if (name === 'bridge' && !st.network.testnet && !view.binfo && !view.binfoLoading) {
    view.binfoLoading = true;
    call('bridgeInfo').then((b) => {
      if (view.name !== 'bridge') return;
      view.binfo = b;
      if (b.enabled) {
        if (!view.from || !b.assets.some((a) => a.id === view.from && a.chainId)) view.from = (b.assets.find((a) => a.id === 'base-eth') || b.assets.find((a) => a.chainId) || {}).id;
        if (!view.to || !b.assets.some((a) => a.id === view.to)) view.to = (b.assets.find((a) => a.id === 'arb-eth' && a.id !== view.from) || b.assets.find((a) => a.id !== view.from) || {}).id;
        brBalance();
      }
      render();
    }).catch(fail);
    view.bjobsLoading = true;
    call('bridgeJobs').then((r) => { if (view.name === 'bridge') { view.bjobs = r.jobs; const el = document.getElementById('br-jobs'); if (el) setHTML(el, brJobsHtml(r.jobs)); } }).catch(() => {});
  }
  if (name === 'approvals' && !view.approvals) {
    const net = st && st.network ? st.network.key : '';
    call('approvals').then((r) => { if (view.name === 'approvals') { view.approvals = { ...r, net }; render(); } }).catch(fail);
  }
  if (name === 'pqMove' && !view.pqm && !view.pqmLoading) {
    view.pqmLoading = true;
    const want = view;
    call('pqVaultQuote', { network: st.network.key, from: st.accounts[st.selected].address }).then((r) => { if (view === want) { view.pqm = r; view.pqmLoading = false; render(); } }).catch((e) => { if (view === want) { view.pqmLoading = false; fail(e); } });
  }
  if ((name === 'pqHybrid' || name === 'pqRotate') && !view.pq && !view.pqLoading) {
    view.pqLoading = true;
    const want = view;
    call('pqInfo').then((r) => { if (view === want) { view.pq = r; view.pqLoading = false; render(); } }).catch((e) => { if (view === want) { view.pqLoading = false; fail(e); } });
  }
  if ((name === 'quantum' || name === 'quantumSend') && !view.qinfo && !view.qLoading) {
    view.qLoading = true;
    const want = view;
    call('quantumInfo').then((r) => { if (view === want) { view.qinfo = r; view.qLoading = false; render(); } }).catch((e) => { if (view === want) fail(e); });
  }
  if (name === 'settings') tick();
  if (name === 'accounts') { const on = app.querySelector('.tag.lime'); if (on) on.closest('.item').scrollIntoView({ block: 'nearest' }); }
  if (name === 'nft' && view.nft) loadMedia([view.nft]);
  if (name === 'approve' && st.pending[0].kind === 'private') {
    call('preview', { id: st.pending[0].id }).then((r) => {
      const el = document.getElementById('pafter');
      if (el) el.textContent = r.review ? `${formatAmount(r.review.after)} ${st.network.symbol}` : r.reviewError || '—';
    }).catch(() => {});
  }
  if (name === 'approve' && st.pending[0].kind === 'tx') {
    const id = st.pending[0].id;
    call('preview', { id }).then((r) => {
      if (!st.pending[0] || st.pending[0].id !== id) return;
      feeShown = { id, maxFee: r.quote ? r.quote.maxFee : null, priceAt: r.priceAt || null };
      const el = document.getElementById('fee');
      if (el) el.textContent = r.quote ? `${feeText(r.quote.maxFee)} ${st.network.symbol}${r.quote.enough ? '' : ' (balance too low)'}` : r.quoteError ? `Cannot estimate: ${r.quoteError}` : '—';
      const d = document.getElementById('describe');
      if (d && r.describe) setHTML(d, describeHtml(r.describe));
      holdConfirm(false);
    }).catch(() => { feeShown = { id, maxFee: null }; holdConfirm(false); });
    // after six seconds without a fee the screen says so; Confirm stays off until a fee limit is known
    setTimeout(() => { if (feeShown.id !== id) { feeShown = { id, maxFee: null }; const el = document.getElementById('fee'); if (el && el.textContent.trim() === '…') el.textContent = 'Still reading the fee…'; holdConfirm(false); } }, 6000);
  }
}
function tick() {
  const el = document.getElementById('locktimer');
  if (!el || !st.locksAt) return;
  const left = Math.max(0, st.locksAt - Date.now());
  const m = Math.floor(left / 60000), s = Math.floor((left % 60000) / 1000);
  el.textContent = `Locks in ${m}:${String(s).padStart(2, '0')} if idle, and when the browser closes.`;
  setTimeout(() => { if (view.name === 'settings') tick(); }, 1000);
}
const go = (name, extra = {}) => { const back = name === 'bridge' && view.name === 'bridgeReview' && view.back ? view.back : {}; view = { name, ...back, ...extra }; note = null; return render(); };
const fail = (e) => {
  busy = false;
  // it may be out: what was typed and reviewed goes, so that no button sends it again; approval windows stay open for it too
  if (e.unsure) { pf = null; feed = null; tot = null; actLooks = 12; return go('unsure', { unsure: e.unsure }); }
  note = { kind: 'bad', text: e.message || String(e) };
  return render();
};

// Amount shortcuts (25%, 50%, 75%, Max): a share of the balance of the chosen asset, written into the amount field.
// For the coin the fee is kept back, so "Max" is the most that can really be sent. Exact integer arithmetic on the
// smallest unit; the field gets a plain decimal number (no thousands separators), which is what "Review" accepts.
const plain = (raw, decimals) => {
  const s = raw.toString().padStart(decimals + 1, '0');
  const whole = decimals ? s.slice(0, -decimals) : s;
  const frac = decimals ? s.slice(-decimals).replace(/0+$/, '') : '';
  return frac ? `${whole}.${frac}` : whole;
};
async function fillAmount(pct) {
  const input = document.getElementById('am');
  if (!input) return;
  const form = input.closest('form');
  const v = Object.fromEntries(new FormData(form).entries());
  let amount;
  let hint = '';
  if (view.name === 'nft') {
    amount = String(view.nft.amount);
  } else {
    if (!pf) pf = await call('portfolio');
    const share = (raw) => (pct >= 100 ? raw : (raw * BigInt(pct)) / 100n);
    const assetSel = view.name === 'swap' ? v.from : v.asset;
    if (assetSel) {
      const t = pf.tokens.find((x) => same(x.address, assetSel));
      if (!t) throw new Error('This token is not in your list any more. Go back and choose it again.');
      const raw = BigInt(t.balance);
      if (raw <= 0n) throw new Error(`You hold no ${t.symbol}.`);
      amount = plain(share(raw), t.decimals);
      hint = `${pct >= 100 ? 'All' : pct + '%'} of ${units(t.balance, t.decimals)} ${t.symbol}`;
    } else if (view.name === 'send' && withVault() && !same(v.to, withVault().vaultAddress)) {
      // the combined balance (0.10.8): Auto = account + vault minus the fees of both transactions; Account / Quantum
      // vault = that source only (core/combined.js maxSend, in the background with fresh balances and fees)
      const src = v.src || view.src || 'auto';
      const r = await call('spendableTotal', { to: v.to, mode: src });
      const max = BigInt(r.max);
      const held = src === 'vault' ? BigInt(r.vault || '0') : src === 'account' ? BigInt(r.account) : BigInt(r.account) + BigInt(r.vault || '0');
      const want = share(held);
      amount = plain(want > max ? max : want, 18);
      const kept = BigInt(r.fee);
      hint = pct < 100 && want <= max
        ? `${pct}% of ${units(held)} ${st.network.symbol}`
        : src === 'vault'
          ? `All of the quantum vault; the account pays the fee (up to ${feeText(plain(kept, 18))} ${st.network.symbol})`
          : BigInt(r.fromVault) > 0n && BigInt(r.fromAccount) > 0n
            ? `Max: account + quantum vault, keeping ${feeText(plain(kept, 18))} ${st.network.symbol} for the fees of both transactions`
            : `Max keeps ${feeText(plain(kept, 18))} ${st.network.symbol} for the fee`;
    } else {
      const r = await call('spendable', { to: view.name === 'swap' ? undefined : v.to });
      // a swap uses up to about 20 times the gas of a plain transfer: keep that much back for its fee
      if (view.name === 'swap') r.reserve = (BigInt(r.reserve) * 20n).toString();
      const max = BigInt(r.balance) - BigInt(r.reserve);
      if (max <= 0n) throw new Error(`Not enough ${st.network.symbol} to pay the network fee.`);
      const want = share(BigInt(r.balance));
      amount = plain(want > max ? max : want, 18);
      hint = pct >= 100 || want > max
        ? `Max keeps ${feeText(plain(BigInt(r.reserve), 18))} ${st.network.symbol} for the fee`
        : `${pct}% of ${units(r.balance)} ${st.network.symbol}`;
    }
  }
  if (view.name === 'swap') {
    view = { ...view, from: v.from || '', to: v.to || '', amount, hint, q: null };
    note = null;
    return render();
  }
  if (view.quote) {
    // a reviewed amount changed: back to "Review" with the new amount
    view = { ...view, to: v.to, asset: v.asset || '', amount, hint, quote: null };
    note = null;
    return render();
  }
  view.hint = hint;
  input.value = amount;
  const h = document.getElementById('am-hint');
  if (h) h.textContent = hint;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

app.addEventListener('click', async (e) => {
  // a click anywhere else closes the open menu of a network
  if (netSheet && netSheet.menu && !e.target.closest('.nmenu, [data-act="net-menu"]')) { netSheet.menu = null; paintNets(); }
  // and the open menu of an email row (0.10.22)
  if (!e.target.closest('.mail-menu, [data-act="mail-menu"]')) mailUi.closeMenu();
  const b = e.target.closest('[data-act]');
  if (b && b.dataset.act === 'pow-stop') { powStop = true; b.disabled = true; b.textContent = 'Stopping…'; return; }
  if (!b || busy) return;
  const act = b.dataset.act;
  try {
    if (act === 'net-open') return openNets();
    if (act === 'net-close') return closeNets();
    if (act === 'net-menu') {
      netSheet.menu = netSheet.menu === b.dataset.key ? null : b.dataset.key;
      paintNets();
      const m = app.querySelector('.nmenu');
      if (m) { m.scrollIntoView({ block: 'nearest' }); m.querySelector('[role="menuitem"]').focus({ preventScroll: true }); }
      return;
    }
    if (act === 'net-add') { netSheet = null; return go('network'); }
    if (act === 'all-go') return openPick(b.dataset.then);
    if (act === 'pick-close') return closePick();
    if (act === 'pick-net' && pickSheet) {
      const then = pickSheet.then;
      return leaveAll(b.dataset.key, then, then === 'send' ? { asset: '' } : {});
    }
    if (act === 'all-row') return leaveAll(b.dataset.net, 'send', { asset: b.dataset.asset || '' });
    if (act === 'net-pick') {
      const key = b.dataset.key;
      netSheet = null;
      // "All networks" changes only what the home page shows; the network sites see stays as it is
      if (key === '__all') {
        await call('setAllView', { on: true });
        tab = 'tokens';
        return go('home');
      }
      if (st.allView) await call('setAllView', { on: false });
      if (key !== st.network.key) {
        await call('setNetwork', { key });
        pf = null; feed = null;
        view = { name: ['send', 'nft', 'addToken', 'swap'].includes(view.name) ? 'home' : view.name === 'quantumSend' ? 'quantum' : isPrivate(view.name) ? 'private' : ['payOys', 'payMail', 'payNet', 'payDone'].includes(view.name) ? 'pay' : view.name };
      }
      return render();
    }
    if (act === 'go') return go(b.dataset.view);
    if (act.startsWith('mail-')) return mailUi.click(act, b); // the Email tab and screens (popup-mail.js)
    if (act === 'tab') { tab = b.dataset.tab; return render(); }
    if (act === 'lock') { await call('lock'); pf = null; feed = null; pfAll = null; pfAllKey = ''; return go('home'); }
    if (act === 'copy') { await navigator.clipboard.writeText(b.dataset.text); return copied(b); }
    if (act === 'send-to') {
      const to = document.getElementById('to');
      to.value = b.dataset.to;
      setHTML(document.getElementById('to-who'), whoHtml(to.value));
      return;
    }
    if (act === 'send-edit') { view = { ...view, quote: null, to: view.toName || view.to, toName: '' }; note = null; return render(); }
    // Pay
    if (act === 'scan-pick') { const i = document.getElementById('scan-img'); if (i) i.click(); return; }
    if (act === 'scan-again') { scanStop(); note = null; scanSet('idle'); return scanStart(); }
    if (act === 'pay-mail') return go('payNet', { intent: { mail: true }, target: MAIL_STORAGE.network, back: 'pay', what: 'Mail storage is paid on' });
    if (act === 'pay-oys') { const on = oysNet(); if (!on) return; return go('payNet', { intent: { oys: true }, target: on.key, back: 'pay', what: `${PAY_SITE} is paid on` }); }
    if (act === 'pay-edit') { const p = view.pay || {}; return go(p.back || 'pay', p.kind === 'oysbio' && p.back === 'payOys' ? { po: p.po, link: p.link, back: p.from } : {}); }
    if (act === 'pay-switch') {
      const target = netOf(view.target), intent = view.intent || {}, back = view.back || 'pay';
      if (!target) return go(back);
      busy = true;
      b.disabled = true;
      b.textContent = 'Switching…';
      try {
        paySwitch = target.key;
        if (st.allView) await call('setAllView', { on: false });
        if (target.key !== st.network.key) await call('setNetwork', { key: target.key });
        pf = null; feed = null; tot = null;
        st = await call('state');
      } finally { busy = false; }
      if (intent.mail) return go('payMail');
      if (intent.oys) return go('payOys');
      if (typeof intent.text === 'string') {
        view = { name: back };
        note = null;
        try { return await payRead(intent.text, intent.from); } catch (e2) {
          if (back === 'payScan') { await render(); scanStop(); return scanSet('bad', e2.message || String(e2)); }
          throw e2;
        }
      }
      return go(back);
    }
    if (act === 'req-open') {
      view.reqOpen = true; note = null;
      await render();
      // the tokens of the account, read if they are not yet: the list of what can be asked for grows in place
      pfNow().then(() => { const s = document.getElementById('rqa'); if (s && view.name === 'receive' && view.reqOpen) setHTML(s, reqOptions(s.value)); }).catch(() => {});
      return;
    }
    if (act === 'req-close') { view.reqOpen = false; view.reqTyped = null; note = null; return render(); }
    if (act === 'req-clear') { view = { name: 'receive' }; note = null; return render(); }
    if (act === 'tot-split') {
      splitOpen = !splitOpen;
      b.setAttribute('aria-expanded', String(splitOpen));
      const sp = document.getElementById('split-slot');
      if (sp) setHTML(sp, splitHtml());
      return;
    }
    // where one OYS payment comes from (0.10.8): the wallet chooses (Auto), or the account or the vault alone
    if (act === 'src') { sendKeep({ src: b.dataset.src, quote: null }); note = null; return render(); }
    if (act === 'soon') { note = { kind: 'ok', text: b.dataset.what + ' is coming soon to OysBio Wallet.' }; return render(); }
    if (act === 'backup-done') {
      // the optional name step, only where the network has a registry; Skip (or no registry) goes on to the wallet
      const r = await loadNames(true).catch(() => null);
      return r && r.on ? go('pickName', { first: true, pick: { q: '' } }) : go('home');
    }
    if (act === 'name-add') {
      // an account whose primary name is gone may still hold names (a bought one never expires): manage those first
      const h = await call('nameHeld').catch(() => null);
      if (h && h.on && h.names.length) return go('names', { held: h, ask: null, releaseAsk: '' });
      return go('pickName', { pick: { q: '' } });
    }
    if (act === 'name-skip') return view.paid ? openNames() : go(view.first ? 'home' : 'accounts');
    if (act === 'names') return openNames();
    if (act === 'name-buy') {
      const h = view.held;
      if (!h || !h.on) return;
      return go('pickName', { pick: { q: '' }, held: h, paid: Number(h.registrationFee) > 0 ? { price: h.registrationFee, symbol: h.symbol } : null });
    }
    if (act === 'nm-cancel') { view.ask = null; note = null; return render(); }
    if (act === 'nm-transfer') return go('nameTransfer', { held: view.held, tf: { name: b.dataset.name } });
    if (act === 'nm-primary' || act === 'nm-renew' || act === 'nm-keep' || act === 'nm-release' || act === 'nm-ok' || act === 'nm-sigs') return await nameManage(act, b.dataset.name);
    if (act === 'name-alt') {
      if (!view.pick) return;
      const i = document.getElementById('nmq');
      view.pick.q = b.dataset.name;
      if (i) i.value = b.dataset.name;
      return nameCheck();
    }
    if (act === 'hide-phrase') return go('phrase');
    if (act === 'send-asset') return go('send', { asset: b.dataset.asset });
    if (act === 'pct') {
      // keep what is typed if this fails and the screen is drawn again with the error
      const f = b.closest('form');
      if (f && view.name === 'send') {
        const v = Object.fromEntries(new FormData(f).entries());
        const changed = view.to !== v.to || view.amount !== v.amount || (view.asset || '') !== (v.asset || '');
        view = { ...view, to: v.to, amount: v.amount, asset: v.asset || '', quote: changed ? null : view.quote };
      }
      return await fillAmount(Number(b.dataset.pct));
    }
    if (act === 'nft') return go('nft', { nft: pf.nfts[Number(b.dataset.index)] });
    if (act === 'select') { await call('select', { index: Number(b.dataset.index) }); return go('home'); }
    if (act === 'to-side') {
      if (panelWindow === null) throw new Error('This browser did not tell which window to open the side panel in.');
      chrome.sidePanel.setOptions({ path: 'popup.html?in=panel', enabled: true }).catch(() => {});
      await chrome.sidePanel.open({ windowId: panelWindow }).catch(() => { throw new Error('This browser could not open the side panel.'); });
      return window.close();
    }
    if (act === 'rename') return go('rename', { kind: b.dataset.kind, index: Number(b.dataset.index) });
    if (act === 'add-account') {
      await call('addAccount', { wallet: Number(b.dataset.wallet || 0) });
      await go('accounts');
      note = { kind: 'ok', text: `${st.accounts[st.selected].name} added and in use.` };
      return render();
    }
    if (act === 'new-wallet') {
      const r = await call('addWallet', {});
      pf = null; feed = null;
      return go('backup', { mnemonic: r.mnemonic, wallet: r.wallet });
    }
    if (act === 'disconnect') { await call('disconnect', { origin: b.dataset.origin }); return render(); }
    if (act === 'bmode' || act === 'bto' || act === 'bmine' || act === 'bmax') {
      const f = b.closest('form');
      if (f) { const v = Object.fromEntries(new FormData(f).entries()); view.amount = v.amount; if (v.recipient != null && v.recipient !== '') view.recipient = v.recipient; }
      if (act === 'bmode') { view.mode = b.dataset.mode; view.routes = null; view.recipient = view.mode === 'private' ? '' : view.recipient; view.toEdit = false; }
      if (act === 'bto') { view.toEdit = true; view.recipient = ''; }
      if (act === 'bmine') { view.toEdit = false; view.recipient = st.accounts[st.selected].address; }
      if (act === 'bmax' && view.bal && view.bal.balance != null) {
        const raw = BigInt(view.bal.balance) - BigInt(view.bal.reserve || 0);
        view.amount = raw > 0n ? plain(raw, view.bal.decimals) : '0';
        view.routes = null;
      }
      note = null;
      return render();
    }
    if (act === 'bconfirm') {
      busy = true;
      await render();
      const r = await call('bridgeConfirm', { id: view.planId });
      busy = false;
      const keep = { mode: view.plan.mode, from: view.plan.from, to: view.plan.to, amount: '', routes: null, bjobs: null, bjobsLoading: false };
      await go('bridge', keep);
      note = { kind: 'ok', text: `Sent from ${r.job.fromChain}. Transaction ${short(r.hash)}. Follow it under Transfers.` };
      return render();
    }
    if (act === 'net-edit') { netSheet = null; return go('network', { key: b.dataset.key }); }
    if (act === 'net-remove') {
      await call('removeNetwork', { key: b.dataset.key });
      pf = null; feed = null;
      if (netSheet) netSheet.menu = null;
      note = { kind: 'ok', text: 'Network removed.' };
      return render();
    }
    if (act === 'revoke') {
      const index = Number(b.dataset.index), p = view.approvals.list[index];
      const args = { from: shown(), kind: p.kind, token: p.token, spender: p.spender, network: view.approvals.net || st.network.key };
      const read = view.revoke && view.revoke.index === index && view.revoke.from === args.from ? view.revoke : null;
      view.revoke = null;
      busy = true;
      // the first press shows the network fee on the button, the second one sends
      if (!read) {
        const q = await call('revokeQuote', args);
        busy = false;
        view.revoke = { index, from: args.from, maxFee: q.maxFee };
        note = q.enough ? null : { kind: 'bad', text: `Not enough ${st.network.symbol} for the network fee.` };
        return render();
      }
      const r = await call('revoke', { ...args, maxFee: read.maxFee });
      busy = false;
      view.approvals.list.splice(index, 1);
      note = { kind: 'ok', text: `Permission removed. Transaction ${short(r.hash)}` };
      return render();
    }
    // ---- Private and Chat (0.10.0): in this window, as pages of their own (app.html); Back there comes here again ----
    if (act === 'private-page' || act === 'chat-page') return inside(act === 'chat-page' ? 'chat' : 'private', st.network.key === 'testnet' ? 'testnet' : 'mainnet');
    if (act === 'inbox-open') return inside(b.dataset.to, b.dataset.net, b.dataset.from);
    if (act === 'inbox-clear') { inbox = await call('inboxClear').then(() => ({ ...(inbox || {}), list: [] })); return render(); }
    if (act === 'prefresh') { privReset(); return go(view.name === 'private' || !isPrivate(view.name) ? 'private' : view.name); }
    if (act === 'phist') { priv.herr = ''; loadHistory(); return paintHistory(); }
    if (act === 'ppage') {
      const to = priv.page + Number(b.dataset.to);
      if (to < 0 || !priv.hist) return;
      if (to * privateRows() < priv.hist.items.length) priv.page = to;
      // the next page is read before it is needed
      if ((to + 1) * privateRows() >= priv.hist.items.length && priv.hist.next !== null) loadHistory(priv.hist.next);
      return paintHistory();
    }
    if (act === 'pentry') return go('privateEntry', { entry: priv.hist.items[Number(b.dataset.index)] });
    if (act === 'popen') {
      busy = true;
      await render();
      await call('privateOpen', privArgs());
      busy = false;
      privReset();
      return go('private');
    }
    if (act === 'pmode') {
      privateKeep(b.closest('form'));
      const f = view.form;
      const to = b.dataset.mode;
      // what is typed goes along: rows into the list and back, one recipient into the first row
      if (to !== f.mode) {
        if (to === 'list' && f.mode === 'rows') f.list = f.rows.filter((r) => r.to.trim() || r.amount.trim()).map((r) => `${r.to.trim()}, ${r.amount.trim()}`).join('\n') || f.list;
        if (to === 'rows' && f.mode === 'list' && f.list.trim()) f.rows = f.list.split(/\r?\n/).filter((x) => x.trim()).slice(0, PRIVATE_LIMITS.maxRecipients).map((x) => { const [to1 = '', ...rest] = x.trim().split(/[\s,;]+/); return { to: to1, amount: rest.join(' ') || f.same }; });
        if (f.mode === 'one' && f.to.trim() && to === 'rows' && !f.rows.some((r) => r.to.trim())) f.rows[0] = { to: f.to, amount: f.amount };
        if (f.mode === 'one' && f.to.trim() && to === 'list' && !f.list.trim()) f.list = `${f.to.trim()}, ${f.amount.trim()}`;
        f.mode = to;
      }
      note = null;
      return render();
    }
    if (act === 'prow-add' || act === 'prow-del') {
      privateKeep(b.closest('form'));
      if (act === 'prow-add') { if (view.form.rows.length < PRIVATE_LIMITS.maxRecipients) view.form.rows.push({ to: '', amount: '' }); } else view.form.rows.splice(Number(b.dataset.index), 1);
      note = null;
      await render();
      const l = document.getElementById('prow-list');
      if (l && act === 'prow-add') { l.scrollTop = l.scrollHeight; const last = l.querySelector('.prow:last-child input'); if (last) last.focus(); }
      return;
    }
    if (act === 'pmax') {
      const form = b.closest('form');
      const input = document.getElementById('am');
      const GWEI9 = 10n ** 9n;
      if (view.name === 'privateAdd') {
        const r = await call('spendable', { to: PRIVATE_VAULT });
        const max = BigInt(r.balance) - BigInt(r.reserve);
        if (max <= 0n) throw new Error(`Not enough ${st.network.symbol} to pay the network fee.`);
        view = { ...view, amount: formatAmount((max / GWEI9) * GWEI9), quote: null, hint: `Max keeps ${feeText(plain(BigInt(r.reserve), 18))} ${st.network.symbol} for the fee` };
        note = null;
        return render();
      }
      const max = BigInt(priv.data.balance) - (view.name === 'privateWithdraw' ? PRIVATE_LIMITS.withdrawFee : 0n);
      input.value = formatAmount(max > 0n ? (max / GWEI9) * GWEI9 : 0n);
      privateKeep(form);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (act === 'pback') return go(view.plan.kind === 'withdraw' ? 'privateWithdraw' : 'privateSend', { form: view.form });
    if (act === 'psign') {
      const p = view.plan;
      busy = true;
      await render();
      const args = { ...privArgs(), from: p.from, kind: p.kind, action: p.action };
      let r;
      try {
        r = await call('privateSend', p.kind === 'withdraw' ? { ...args, to: p.recipients[0][0], amount: p.recipients[0][1] } : { ...args, recipients: p.recipients });
      } catch (e) {
        // refused, or nothing was signed: back to the form as it was typed, with the reason above its buttons; Review
        // reads the balance and its number again before anything else is signed
        busy = false;
        privReset();
        view = { name: p.kind === 'withdraw' ? 'privateWithdraw' : 'privateSend', form: view.form };
        note = { kind: 'bad', text: e.message || String(e) };
        return render();
      }
      busy = false;
      privReset();
      return go('privateDone', { done: { state: r.state, action: r.action, signers: r.signers || 0, problem: r.problem || '', order: r.order } });
    }
    if (act === 'pagain') {
      busy = true;
      b.disabled = true;
      b.textContent = 'Asking…';
      let r;
      try { r = await call('privateAgain', privArgs()); } finally { busy = false; }
      privReset();
      if (r.state === 'none') return go('private');
      return go('privateDone', { done: { state: r.state, action: r.action, signers: r.signers || 0, problem: r.problem || '', order: r.order } });
    }
    if (act === 'unsure-done') { tab = 'activity'; return go('home'); }
    if (act === 'pdone') return go(approveMode ? 'home' : 'private');
    // ---- hybrid signatures ----
    if (act === 'pq-move') {
      const m = view.pqm;
      if (!m) return;
      busy = true;
      b.disabled = true;
      b.textContent = 'Moving…';
      let r;
      try {
        r = await call('pqVaultMove', { network: m.network, from: st.accounts[st.selected].address, vault: m.vault, amount: m.amount, maxFee: m.maxFee });
      } finally {
        busy = false;
      }
      pqL = null;
      await go('home');
      note = r && r.success === false ? { kind: 'bad', text: `Key #${r.key} is used, but the transfer failed inside the vault: nothing moved. Transaction ${short(r.hash)}` } : { kind: 'ok', text: `Moved to this account. Transaction ${short(r.hash)}` };
      await loadAssets(true);
      return render();
    }
    if (act === 'pq-enrol' || act === 'pq-rotate') {
      const q = view.pq;
      const a = st.accounts[st.selected];
      busy = true;
      b.disabled = true;
      b.textContent = 'Sending…';
      let r;
      try {
        r = act === 'pq-enrol'
          ? await call('pqEnrol', { network: q.network, maxFee: q.maxFee, checks: [!!view.pqChecks?.[0], !!view.pqChecks?.[1]], from: a.address })
          : await call('pqRotate', { network: q.network, maxFee: q.maxFee, from: a.address });
      } finally {
        busy = false;
      }
      // shown as hybrid only once oys_pqAccount says so (section 8.9): re-read for up to a minute
      await go('pqHybrid', { pqWait: r.hash });
      note = { kind: 'ok', text: `Sent to the network. Transaction ${short(r.hash)} is pending.` };
      const want = view;
      for (let i = 0; i < 20 && view === want; i++) {
        await new Promise((res) => setTimeout(res, 3000));
        // a transaction that failed in its block is said so at once (0.10.20); its receipt is read like any other
        const chk = await call('activityCheck', { hash: r.hash }).catch(() => null);
        if (view !== want) break;
        if (chk && chk.state === 'failed') { view.pq = null; note = { kind: 'bad', text: `The transaction failed on the network: only the network fee was paid. Transaction ${short(r.hash)}` }; return render(); }
        const info = await call('pqInfo').catch(() => null);
        if (view !== want || !info) continue;
        const ok = act === 'pq-enrol' ? info.view === 'hybrid' : info.status && info.status !== (q.status || '');
        if (ok) { view.pq = info; pqL = null; note = { kind: 'ok', text: act === 'pq-enrol' ? 'This address now uses hybrid signatures.' : 'The post-quantum key was changed.' }; return render(); }
      }
      if (view === want) { view.pq = null; note = { kind: 'warn', text: 'The network has not confirmed it yet. Look again in a moment.' }; return render(); }
      return;
    }
    // ---- the quantum vault (0.7.3) ----
    if (act === 'qswitch') { await call('setNetwork', { key: 'mainnet' }); pf = null; feed = null; return go('quantum'); }
    if (act === 'qfund') return go('send', { asset: '', to: view.qinfo.address });
    if (act === 'qsend') return go('quantumSend', { qinfo: view.qinfo });
    if (act === 'qmax') {
      const f = b.closest('form');
      const v = Object.fromEntries(new FormData(f).entries());
      const q = view.qinfo;
      const t = v.asset ? (q.tokens || []).find((x) => same(x.address, v.asset)) : null;
      view = { ...view, to: v.to, asset: v.asset || '', amount: plain(BigInt(t ? t.balance : q.balance), t ? t.decimals : 18), qquote: null };
      note = null;
      return render();
    }
    if (act === 'qcreate' || act === 'qresend') {
      const net = view.qinfo.network;
      busy = true;
      b.disabled = true;
      b.textContent = act === 'qcreate' ? 'Creating the vault…' : 'Sending…';
      let r;
      try {
        r = await call(act === 'qcreate' ? 'quantumCreate' : 'quantumResend', { network: net, vault: view.qinfo.address, feeShown: view.qinfo.feeShown });
      } finally {
        busy = false;
      }
      pf = null; feed = null;
      await go('quantum');
      if (act === 'qcreate') note = { kind: 'ok', text: r.hash ? `Vault created. Transaction ${short(r.hash)}` : 'The vault already exists.' };
      else note = r.success ? { kind: 'ok', text: `Sent with key #${r.key}. Transaction ${short(r.hash)}` } : { kind: 'bad', text: `Key #${r.key} is used, but the transfer failed inside the vault: nothing moved. Transaction ${short(r.hash)}` };
      return render();
    }
    if (act === 'remove-token') { await call('removeToken', { address: b.dataset.address }); pf = null; await render(); return loadAssets(true); }
    if (act === 'resolve') {
      if (b.dataset.approve === '1' && (b.dataset.id !== heldId || Date.now() - heldAt < 1000 || !feeRead(b.dataset.id))) return;
      busy = true;
      await render();
      // the fee that was shown bounds what is signed; without one, the price of gas when the request was read
      const r = await call('resolve', { id: b.dataset.id, approve: b.dataset.approve === '1', from: shown(), ...(feeShown.id === b.dataset.id && feeShown.maxFee != null ? { maxFee: feeShown.maxFee } : feeShown.id === b.dataset.id && feeShown.priceAt ? { priceAt: feeShown.priceAt } : {}) });
      busy = false;
      pf = null; feed = null;
      // a private send that a site asked for: the user sees the outcome, the site hardly anything
      if (r.done) { privReset(); return go('privateDone', { done: r.done }); }
      note = r.error ? { kind: 'bad', text: r.error } : null;
      return render();
    }
  } catch (err) {
    return fail(err);
  }
});

// Confirm on a request that just appeared, or in a window that just got focus, is off for one second: a double click on the
// previous request (or on a page under the window) cannot confirm this one
let heldId = null;
let heldAt = 0;
// the fee the screen shows for a transaction: Confirm waits for it, and the wallet signs at most 1.25 times of it
let feeShown = { id: null, maxFee: null };
const feeRead = (id) => { const p = st && st.pending.find((x) => x.id === id); return !p || p.kind !== 'tx' || feeShown.id === id && feeShown.maxFee != null; }; // no fee bound (slow or failed preview) = no Confirm; a late answer enables it
function holdConfirm(reset) {
  const b = document.querySelector('[data-hold="1"]');
  if (!b) return;
  if (reset || b.dataset.id !== heldId) { heldId = b.dataset.id; heldAt = Date.now(); }
  b.disabled = true;
  const left = Math.max(0, 1000 - (Date.now() - heldAt));
  setTimeout(() => {
    const x = document.querySelector('[data-hold="1"]');
    if (x && x.dataset.id === heldId && !busy && !document.getElementById('moved') && Date.now() - heldAt >= 1000) x.disabled = !feeRead(heldId);
    else if (x && x.dataset.id === heldId && !busy && !document.getElementById('moved')) holdConfirm(false);
  }, left + 20);
}
new MutationObserver(() => holdConfirm(false)).observe(app, { childList: true, subtree: true });
window.addEventListener('focus', () => holdConfirm(true));

function paintMeter(value) {
  const m = document.getElementById('pw-meter');
  if (!m) return;
  const r = passwordStrength(value);
  m.dataset.score = String(r.score);
  m.querySelector('i').style.width = `${r.score * 25}%`;
  m.querySelector('.pw-label').textContent = r.label;
}
app.addEventListener('input', (e) => {
  if (e.target && e.target.id === 'pw') paintMeter(e.target.value); // advice only, the minimum stays 8 characters
  if (netSheet && e.target && e.target.id === 'net-q') { netSheet.q = e.target.value; netSheet.menu = null; return paintNets(); }
  if (note && /^private(Send|Withdraw|Add)$/.test(view.name)) { note = null; for (const n of app.querySelectorAll('.pad > .note[role]')) n.remove(); }
  if (view.name === 'privateSend' && view.form) {
    privateKeep(e.target.closest('form'));
    const el = document.getElementById('psum');
    if (el) setHTML(el, privateSumHtml());
    return;
  }
  if (view.name === 'pickName' && e.target && e.target.id === 'nmq' && view.pick) { view.pick.q = e.target.value; note = null; return nameCheck(); }
  if (view.name === 'send' && e.target) {
    if (e.target.id === 'am') {
      e.target.dataset.size = sizeOf(e.target.value);
      setHTML(document.getElementById('am-fiat'), amountWorth(e.target.value, document.getElementById('as').value));
    } else if (e.target.id === 'to' && document.getElementById('to-who')) setHTML(document.getElementById('to-who'), whoHtml(e.target.value, view.name === 'quantumSend'));
    return;
  }
  if (view.name !== 'bridge' || !e.target || e.target.id !== 'am') return;
  if (view.routes) { view.routes = null; const r = document.getElementById('br-routes'); if (r) r.replaceChildren(); const g = document.getElementById('br-go'); if (g) g.textContent = 'Compare routes'; }
});

app.addEventListener('change', async (e) => {
  const what = e.target.dataset.change;
  try {
    // Pay → Choose an image: read in this tab, never uploaded; what is refused is said under the frame
    if (what === 'scan-file' && view.name === 'payScan') {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file || busy) return;
      scanStop();
      note = null;
      scanSet('image');
      let text;
      try { text = await decodeFile(file); } catch (e2) { return scanSet('bad', e2.message || String(e2)); }
      return await scanFound(text, 'qr');
    }
    if (what === 'pq-check' && view.name === 'pqHybrid') {
      const c = [...(view.pqChecks || [false, false])];
      c[Number(e.target.dataset.index) === 1 ? 1 : 0] = !!e.target.checked;
      view.pqChecks = c;
      view.pqMore = !!document.getElementById('pq-more')?.open;
      return render();
    }
    // the Email tab follows OysBio Mail (0.10.22, mail-sync.js): read, starred, in Trash, deleted; off: the wallet asks email.oys.bio nothing
    if (what === 'alert-sync') {
      const r = await call('mailSyncSet', { on: !!e.target.checked });
      inbox = { ...(inbox || { list: [] }), settings: { ...((inbox && inbox.settings) || { watch: true, desktop: false }), sync: r.on } };
      note = { kind: 'ok', text: r.on ? 'Saved. The Email tab follows OysBio Mail.' : 'Saved. The Email tab no longer asks OysBio Mail.' };
      return render();
    }
    if (what === 'alert-watch' || what === 'alert-desktop' || what === 'alert-mail') {
      const want = { watch: document.getElementById('al-watch').checked, desktop: document.getElementById('al-desk').checked, mail: document.getElementById('al-mail') ? document.getElementById('al-mail').checked : undefined };
      // alerts of the computer need the browser's permission: asked here, at the user's click, never at install or update
      if (what === 'alert-desktop' && want.desktop && !(await chrome.permissions.request({ permissions: ['notifications'] }).catch(() => false))) {
        want.desktop = false;
        note = { kind: 'bad', text: 'The browser did not allow alerts. The count on the wallet icon and the list here still work.' };
      }
      const r = await call('alertsSet', want);
      inbox = { ...(inbox || { list: [] }), settings: r.settings };
      if (!note) note = { kind: 'ok', text: r.settings.watch ? 'Saved.' : 'The wallet no longer looks for new messages and private transfers.' };
      await render();
    } else if (what === 'net-test') {
      showTest = e.target.checked;
      try { localStorage.setItem('oys_show_test', showTest ? '1' : '0'); } catch {}
      paintNets();
      const t = document.getElementById('net-test');
      if (t) t.focus();
      if (allNow()) loadAll(false); // the all view adds or drops test networks
    } else if (what === 'fiat') {
      await call('setFiat', { code: e.target.value });
      note = { kind: 'ok', text: `Values are now shown in ${fiatOf(MARKET, e.target.value).name}.` };
      await render();
    } else if (what === 'autolock') {
      await call('setAutoLock', { minutes: Number(e.target.value) });
      note = { kind: 'ok', text: 'Lock time saved.' };
      await render();
    } else if (what === 'keyfile') {
      // the keystore file is read here and kept only in this screen until it is imported
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      if (file.size > 64 * 1024) throw new Error('This file is too large to be a keystore file.');
      const text = await file.text();
      let info;
      try {
        const j = JSON.parse(text);
        const ok = j && (j.crypto || j.Crypto) && Number(j.version) === 3;
        info = !ok ? 'Not an Ethereum keystore file (version 3)' : j.address ? `Account ${short('0x' + String(j.address).replace(/^0x/i, ''))}` : 'Keystore file, version 3';
      } catch {
        info = 'This is not a JSON file';
      }
      view.json = text;
      view.fileName = file.name;
      view.fileInfo = info;
      document.getElementById('kf-name').textContent = file.name;
      document.getElementById('kf-info').textContent = info;
    } else if (what === 'bridge') {
      const f = e.target.closest('form');
      const v = Object.fromEntries(new FormData(f).entries());
      const fromChanged = v.from !== view.from;
      const t = view.binfo && view.binfo.assets.find((a) => a.id === v.to);
      view = { ...view, from: v.from, to: v.to, amount: v.amount, routes: null, recipient: t && view.recipient && ((t.evm && /^0x[0-9a-fA-F]{40}$/.test(view.recipient)) || (!t.evm && !/^0x/.test(view.recipient))) ? view.recipient : '' };
      if (fromChanged) { view.bal = null; brBalance(); }
      note = null;
      await render();
    } else if (what === 'swap') {
      const f = e.target.closest('form');
      const v = Object.fromEntries(new FormData(f).entries());
      view = { ...view, from: v.from || '', to: v.to || '', amount: v.amount, q: null, hint: '' };
      note = null;
      await render();
    } else if (what === 'qasset') {
      const v = Object.fromEntries(new FormData(e.target.closest('form')).entries());
      view = { ...view, to: v.to, amount: '', asset: e.target.value, qquote: null };
      note = null;
      await render();
    } else if (what === 'asset') {
      // another asset, another balance: the same screen, drawn for it
      sendKeep({ asset: e.target.value, quote: null, hint: '' });
      note = null;
      await render();
    }
  } catch (err) {
    fail(err);
  }
});

// Escape closes the menu of a network first, then the network picker
document.addEventListener('keydown', (e) => {
  // the Email tab (0.10.22): the menu of a row, then selecting
  if (e.key === 'Escape' && mailUi.escape()) { e.preventDefault(); return; }
  if (e.key === 'Escape' && pickSheet) { e.preventDefault(); return closePick(); }
  if (e.key !== 'Escape' || !netSheet) return;
  e.preventDefault();
  if (netSheet.menu) { netSheet.menu = null; paintNets(); } else closeNets();
});

// asks the background what would be signed: checked against the balance, the limits and the state of the service
async function privateReview(f, args) {
  const btn = f.querySelector('button[type="submit"]');
  busy = true;
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  try { return await call('privateReview', { ...privArgs(), ...args }); } finally { busy = false; }
}

app.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) return;
  const f = e.target;
  const v = Object.fromEntries(new FormData(f).entries());
  try {
    switch (f.dataset.form) {
      case 'create':
      case 'import':
      case 'start-key':
      case 'start-json': {
        if (v.password !== v.again) throw new Error('The two passwords are not the same.');
        const args = { password: v.password };
        if (f.dataset.form === 'import') args.mnemonic = v.mnemonic;
        if (f.dataset.form === 'start-key') args.key = v.key;
        if (f.dataset.form === 'start-json') {
          args.json = view.json || v.json;
          args.filePassword = v.filePassword;
          if (!args.json || !String(args.json).trim()) throw new Error('Choose a keystore file or paste its text.');
          // scrypt can take a few seconds: the screen is not drawn again meanwhile, so nothing typed is lost
          busy = true;
          const btn = f.querySelector('button[type="submit"]');
          if (btn) { btn.disabled = true; btn.textContent = 'Decrypting…'; }
        }
        const r = await call('create', args);
        busy = false;
        return r.mnemonic ? go('backup', { mnemonic: r.mnemonic }) : go('home');
      }
      case 'unlock':
        await call('unlock', { password: v.password });
        return go(tabView === 'payScan' ? 'payScan' : 'home'); // the scanner tab stays the scanner
      case 'reset':
        await call('reset', { confirm: v.confirm });
        pf = null; feed = null;
        return go('welcome');
      case 'reveal': {
        const r = await call('reveal', { password: v.password });
        return go('phrase', { revealed: true, mnemonic: r.mnemonic, phrases: r.phrases || [] });
      }
      case 'change-password':
        if (v.next !== v.again) throw new Error('The two new passwords are not the same.');
        await call('changePassword', { current: v.current, next: v.next });
        await go('password');
        note = { kind: 'ok', text: 'Password changed.' };
        return render();
      case 'rename': {
        const r = await call(view.kind === 'wallet' ? 'renameWallet' : 'renameAccount', view.kind === 'wallet' ? { id: view.index, name: v.name } : { index: view.index, name: v.name });
        await go('accounts');
        note = { kind: 'ok', text: `Renamed to ${r.name}.` };
        return render();
      }
      case 'import-key':
        await call('importKey', { key: v.key, name: v.name });
        pf = null; feed = null;
        await go('accounts');
        note = { kind: 'ok', text: `${st.accounts[st.selected].name} imported and in use.` };
        return render();
      case 'import-phrase': {
        const r = await call('addWallet', { mnemonic: v.mnemonic, name: v.name });
        pf = null; feed = null;
        await go('accounts');
        note = { kind: 'ok', text: `${r.wallet} added. Its first account is in use.` };
        return render();
      }
      case 'import-json': {
        const json = view.json || v.json;
        if (!json || !String(json).trim()) throw new Error('Choose a keystore file or paste its text.');
        // decrypting can take a few seconds (scrypt); the screen is not drawn again meanwhile, so nothing typed is lost
        busy = true;
        const btn = f.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Decrypting…'; }
        const r = await call('importKeystore', { json, password: v.password, name: v.name });
        busy = false;
        pf = null; feed = null;
        await go('accounts');
        note = { kind: 'ok', text: `${st.accounts[st.selected].name} (${short(r.address)}) imported and in use.` };
        return render();
      }
      case 'network': {
        const editing = !!view.key;
        view.draft = v;
        busy = true;
        const btn = f.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Asking the RPC…'; }
        try {
          if (view.key) await call('setRpc', { key: view.key, rpc: v.rpc });
          else await call('addNetwork', { name: v.name, rpc: v.rpc, chainId: v.chainId, symbol: v.symbol, explorer: v.explorer });
        } finally {
          busy = false;
        }
        pf = null; feed = null;
        await go('networks');
        note = { kind: 'ok', text: editing ? 'RPC saved.' : 'Network added. Choose it at the top.' };
        return render();
      }
      case 'add-token': {
        const r = await call('addToken', { address: v.address });
        pf = null;
        tab = 'tokens';
        await go('home');
        note = { kind: 'ok', text: `${r.token.symbol} added.` };
        return render();
      }
      case 'bridge': {
        const b = view.binfo;
        if (!b || !b.enabled) return;
        const fromA = b.assets.find((a) => a.id === v.from);
        const toA = b.assets.find((a) => a.id === v.to);
        if (!fromA || !toA || v.from === v.to) throw new Error('Choose two different assets.');
        const amount = toUnits(v.amount, fromA.decimals);
        if (amount == null || amount <= 0n) throw new Error(`Enter an amount of ${fromA.symbol}.`);
        const toWallet = toA.evm && (view.mode || 'standard') === 'standard' && !view.toEdit;
        const recipient = toWallet ? st.accounts[st.selected].address : String(v.recipient || '').trim();
        if (!recipient) throw new Error(`Enter the address on ${toA.chain}.`);
        view = { ...view, from: v.from, to: v.to, amount: v.amount, recipient: toWallet ? view.recipient : recipient };
        const key = brKey();
        if (!view.routes || view.routesFor !== key) {
          busy = true;
          const btn = f.querySelector('button[type="submit"]');
          if (btn) { btn.disabled = true; btn.textContent = 'Comparing routes…'; }
          try {
            const { routes } = await call('bridgeRoutes', { mode: view.mode || 'standard', from: v.from, to: v.to, amount: amount.toString() });
            view.routes = routes;
            view.routesFor = key;
            view.pick = null;
          } finally {
            busy = false;
          }
          note = null;
          return render();
        }
        const router = v.route || (view.routes.find((r) => r.best) || {}).router;
        if (!router) throw new Error('Choose a route.');
        busy = true;
        const btn = f.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Getting a firm quote…'; }
        try {
          const r = await call('bridgePrepare', { mode: view.mode || 'standard', router, from: v.from, to: v.to, amount: amount.toString(), recipient, estimates: view.routes });
          busy = false;
          const back = { mode: view.mode, from: v.from, to: v.to, amount: v.amount, recipient: view.recipient, toEdit: view.toEdit, binfo: view.binfo, bal: view.bal };
          return go('bridgeReview', { plan: r.plan, fee: r.fee, planId: r.id, back });
        } finally {
          busy = false;
        }
      }
      case 'swap': {
        const args = { fromToken: v.from || undefined, toToken: v.to || undefined, amount: v.amount, slippageBps: 50, network: st.network.key };
        const same3 = view.q && view.net === st.network.key && (view.from || '') === (v.from || '') && (view.to || '') === (v.to || '') && view.amount === v.amount;
        if (!same3) {
          busy = true;
          const btn = f.querySelector('button[type="submit"]');
          if (btn) { btn.disabled = true; btn.textContent = 'Asking the router…'; }
          const q = await call('swapQuote', args);
          busy = false;
          view = { ...view, from: v.from || '', to: v.to || '', amount: v.amount, q, net: args.network };
          note = null;
          return render();
        }
        busy = true;
        await render();
        const r = await call('swap', { from: shown(), ...args, network: view.net, minOut: view.q.minOut, priceAt: view.q.priceAt });
        busy = false;
        pf = null; feed = null;
        tab = 'activity';
        await go('home');
        note = { kind: 'ok', text: `${r.kind === 'swap' ? 'Swapped' : r.kind === 'wrap' ? 'Wrapped' : 'Unwrapped'} ${units(r.amountIn, r.fromDecimals)} ${r.fromSymbol} for ${r.kind === 'swap' ? 'about ' : ''}${units(r.amountOut, r.toDecimals)} ${r.toSymbol}. Transaction ${short(r.hash)}` };
        return render();
      }
      case 'psend': {
        privateKeep(f);
        const r = privateLines();
        const first = r.lines.find((l) => l.problem);
        if (!r.lines.length) throw new Error('Enter a recipient and an amount.');
        if (r.tooMany) throw new Error(`At most ${PRIVATE_LIMITS.maxRecipients} wallets in one send.`);
        if (first) throw new Error(view.form.mode === 'one' ? first.problem : `${view.form.mode === 'rows' ? 'Row' : 'Line'} ${first.row}: ${first.problem}`);
        const plan = await privateReview(f, { kind: 'send', recipients: r.lines.map((l) => [l.address, l.amount.toString()]) });
        return go('privateReview', { plan, form: view.form });
      }
      case 'pwithdraw': {
        view.form = { kind: 'withdraw', to: v.to, amount: v.amount };
        const amount = parseAmount(v.amount);
        const problem = recipientProblem(v.to) || amountProblem(amount);
        if (problem) throw new Error(problem);
        const plan = await privateReview(f, { kind: 'withdraw', to: v.to.trim(), amount: amount.toString() });
        return go('privateReview', { plan, form: view.form });
      }
      case 'padd': {
        const amount = parseAmount(v.amount);
        const problem = amountProblem(amount) || (amount < PRIVATE_LIMITS.minDeposit ? addMinimum() : '');
        const reviewed = view.quote && view.amount === v.amount;
        view = { ...view, amount: v.amount, ...(reviewed ? {} : { quote: null }) };
        if (problem) throw new Error(problem);
        const args = { ...privArgs(), amount: amount.toString() };
        const btn = f.querySelector('button[type="submit"]');
        busy = true;
        if (btn) { btn.disabled = true; btn.textContent = reviewed ? 'Sending…' : 'Checking…'; }
        try {
          if (!reviewed) view = { ...view, quote: await call('privateAddQuote', args) };
          else {
            let r;
            try { r = await call('privateAdd', { ...args, maxFee: view.quote.maxFee }); } catch (e) { view = { ...view, quote: null }; throw e; }
            busy = false;
            privReset();
            pf = null; feed = null;
            await go('private');
            note = { kind: 'ok', text: `On its way: ${formatAmount(amount)} ${st.network.symbol}. It counts after 20 blocks, about a minute. Transaction ${short(r.hash)}` };
            return render();
          }
        } finally { busy = false; }
        note = null;
        return render();
      }
      case 'qsend': {
        // first Review (checks, fee; nothing signed), then "Sign and send" with the reviewed network
        // a wallet name works as on Send (0.10.15): resolved at Review, and Sign and send uses the reviewed address
        const named = typeof v.to === 'string' && !/^0x/i.test(v.to.trim()) && recipientKind(v.to).kind === 'name';
        const args = { to: named && view.qto ? view.qto : v.to, amount: v.amount, token: v.asset || undefined, network: st.network.key };
        const btn = f.querySelector('button[type="submit"]');
        if (!view.qquote || view.net !== st.network.key || view.to !== v.to || view.amount !== v.amount || (view.asset || '') !== (v.asset || '')) {
          view = { ...view, to: v.to, amount: v.amount, asset: v.asset || '', qquote: null, qto: '' };
          if (named) {
            if (!nmOn()) throw new Error('Wallet names are not on this network. Use the 0x address.');
            args.to = (await call('nameResolve', { name: recipientKind(v.to).name })).address;
          }
          busy = true;
          if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
          let qq;
          try {
            // a check through the network that is not finished goes on by itself while this screen is open (each round reads for
            // at most 150 seconds and saves how far it came)
            for (let round = 1; ; round++) {
              try {
                qq = await call('quantumQuote', args);
                break;
              } catch (e) {
                const m = String((e && e.message) || e);
                if (round >= Q_ROUNDS || !m.startsWith(Q_CONTINUE)) throw e;
                const done = /\((\d{1,3})%\)/.exec(m);
                if (btn) btn.textContent = done ? `Checking through the network… ${done[1]}%` : 'Checking through the network…';
              }
            }
          } finally { busy = false; }
          view = { ...view, to: v.to, amount: v.amount, asset: v.asset || '', qquote: qq, qto: args.to, net: args.network };
          note = null;
          return render();
        }
        busy = true;
        if (btn) { btn.disabled = true; btn.textContent = 'Signing and sending…'; }
        let r;
        try { r = await call('quantumSend', { ...args, network: view.net, vault: view.qquote.vault, maxFee: view.qquote.maxFee }); } finally { busy = false; }
        pf = null; feed = null;
        await go('quantum');
        note = r.success ? { kind: 'ok', text: `Sent with key #${r.key}. Transaction ${short(r.hash)}` } : { kind: 'bad', text: `Key #${r.key} is used, but the transfer failed inside the vault: nothing moved. Transaction ${short(r.hash)}` };
        return render();
      }
      case 'name-pick': {
        const p = view.pick, name = normalizeName(p && p.q);
        if (!nameFree(p)) throw new Error('Pick a free name first.');
        const first = !!view.first, from = shown(), network = st.network.key;
        const ns = await loadNames(true);
        if (!ns || !ns.on) throw new Error('Wallet names are not on this network.');
        const [now] = (await call('nameStatus', { names: [name] })).list;
        if (now.status !== 'available') { p.status = now; throw new Error(statusWords(now, name).text); }
        if (view.paid) return await buyName(p, name, ns);
        busy = true;
        // more work for shorter names (5 characters: 64 times an 8-character one), fixed in the contract
        const bits = nameDifficulty(name, ns.difficulty);
        p.work = bits > Number(ns.difficulty) + 2 ? 'Making the free proof of work… short names take a few minutes.' : 'Making the free proof of work… this takes a few seconds.';
        p.pct = 0; powStop = false;
        await render();
        const paintWork = (t, pct = null) => workPaint(p, t, pct);
        try {
          const expect = 2 ** bits;
          const { powNonce } = await minePow({ name, owner: from, chainId: ns.chainId, contract: ns.contract, difficulty: bits, onProgress: (tries) => (powStop ? false : paintWork(`Making the free proof of work… ${powPct(tries, expect)}%`, powPct(tries, expect))) });
          // step 1 of 2: a hidden reservation, so nobody who sees the registration coming can take the name first
          let r;
          if (await pqDirect()) {
            // hybrid signatures (section 8.11): the account sends commit and register itself, free of any fee, the network fee only
            paintWork('Reserving your name… (step 1 of 2, a small network fee)');
            const qc = await call('nameTx', { action: 'commit', name, from, network });
            await call('nameTx', { action: 'commit', name, price: '0', maxFee: qc.maxFee, from, network, sign: true });
            paintWork('Registering your name… (step 2 of 2, a small network fee)');
            const qr = await call('nameTx', { action: 'register', name, powNonce: powNonce.toString(), from, network });
            if (qr.price !== '0') throw new Error(`This name now costs ${qr.price} ${qr.symbol}. Nothing was paid.`);
            r = await call('nameTx', { action: 'register', name, powNonce: powNonce.toString(), price: '0', maxFee: qr.maxFee, from, network, sign: true });
          } else {
            paintWork('Reserving your name… (step 1 of 2, a few seconds)');
            await call('nameCommit', { name, from, network });
            paintWork('Signing and registering your name… (step 2 of 2)');
            r = await call('nameAct', { action: 'register', name, powNonce: powNonce.toString(), from, network });
          }
          busy = false;
          await loadNames(true);
          return go('nameDone', { done: r.name || name, expiry: r.expiry, first });
        } catch (e) { p.work = ''; p.pct = null; busy = false; if (e.message === 'stopped') return powStopped(); throw e; }
      }
      case 'name-transfer': {
        const t = view.tf, network = st.network.key, from = shown();
        if (!t.quote) {
          const to = String(v.to || '').trim(), again = String(v.again || '').trim();
          if (!/^0x[0-9a-fA-F]{40}$/.test(to)) throw new Error('Enter the full address to send the name to (0x and 40 characters).');
          if (!same(to, again)) { Object.assign(t, { to, again }); throw new Error('The two addresses differ. Type the same address twice.'); }
          if (same(to, from)) throw new Error('That is this account.');
          busy = true;
          try { t.quote = await call('nameTx', { action: 'transfer', name: t.name, to, again, from, network }); } finally { busy = false; }
          Object.assign(t, { to, again });
          note = null;
          return render();
        }
        busy = true; note = { kind: 'ok', text: 'Sending…' };
        await render();
        try { await call('nameTx', { action: 'transfer', name: t.name, to: t.to, again: t.again, price: '0', maxFee: t.quote.maxFee, from, network, sign: true }); } finally { busy = false; }
        await loadNames(true);
        await openNames();
        note = { kind: 'ok', text: `${t.name} now belongs to ${short(t.to)}.` };
        return render();
      }
      // Pay: a pasted link goes the way of a scanned code; on the scanner, what is refused is said under the frame
      case 'pay-link': {
        const text = String(v.link || '');
        const btn = f.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Reading…'; }
        try {
          if (view.name === 'payScan') return await scanFound(text, 'link');
          view.typed = text;
          return await payRead(text, 'link');
        } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = 'Read'; } }
      }
      // oysbio.com: the code and the plan (or a top-up link and its amount), checked here and again in the background before signing
      case 'pay-oys': {
        const n = st.network, c = payContractOf(n.id), link = view.link;
        if (!c) throw new Error(`Payments to ${PAY_SITE} are not open on ${n.name} yet.`);
        view.po = { code: v.code || '', plan: link ? 'topup' : v.plan || 'standard', amount: v.amount || '' };
        const plan = PLANS[view.po.plan];
        if (!plan) throw new Error('Choose a plan.');
        let code = '', ref, product, amount;
        if (link) {
          ref = link.ref; product = link.product;
        } else {
          code = cleanCode(v.code);
          if (!code) throw new Error(`Enter the top-up code ${PAY_SITE} shows you: 4 to 64 letters, numbers or dashes.`);
          ref = refOf(code); product = productOf(plan.product);
        }
        if (plan.price) amount = plan.price;
        else {
          // a top-up: never 0 (OysBioPay refuses ZeroAmount) and never above what a payment can be, caught before anything is signed
          const a = coinAmount(v.amount, n.symbol);
          if (a.error) throw new Error(a.error);
          amount = weiText(a.wei);
        }
        busy = true;
        const btn = f.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
        let quote;
        try { quote = await call('quote', { to: c, amount, network: n.key, pay: { ref, product } }); } finally { busy = false; }
        return go('send', { to: c, amount, asset: '', src: '', toName: '', quote, net: n.key, read: link ? link.read : '', pay: { kind: 'oysbio', plan: plan.key, code, ref, product, back: 'payOys', po: view.po, link, from: view.back || 'pay' } });
      }
      // mail storage: 1,000 OYS to the OysBio fee vault, on Mainnet only
      case 'pay-mail': {
        if (st.network.key !== MAIL_STORAGE.network) return go('payNet', { intent: { mail: true }, target: MAIL_STORAGE.network, back: 'payMail', what: 'Mail storage is paid on' });
        busy = true;
        const btn = f.querySelector('button[type="submit"]');
        if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
        let quote;
        try { quote = await call('quote', { to: MAIL_STORAGE.to, amount: MAIL_STORAGE.price, network: MAIL_STORAGE.network }); } finally { busy = false; }
        return go('send', { to: MAIL_STORAGE.to, amount: MAIL_STORAGE.price, asset: '', src: '', toName: '', quote, net: MAIL_STORAGE.network, pay: { kind: 'mail', back: 'payMail' } });
      }
      // Receive → Amount: an EIP-681 request for the coin or a listed token; zero, too many decimals and too much are refused
      case 'req-amount': {
        const a = st.accounts[st.selected];
        view.reqTyped = { amount: v.amount || '', asset: v.asset || '' };
        const asset = reqAssets().find((x) => same(x.value, v.asset || '')) || reqAssets()[0];
        const r = requestAmount(v.amount, asset.decimals, asset.symbol);
        if (r.error) throw new Error(r.error);
        const link = asset.value ? requestTokenLink(asset.value, st.network.id, a.address, r.units) : requestLink(a.address, st.network.id, r.units);
        view = { name: 'receive', req: { net: st.network.key, address: a.address, amount: plain(r.units, asset.decimals), symbol: asset.symbol, token: asset.value, link } };
        note = null;
        return render();
      }
      case 'send':
      case 'send-nft': {
        const nft = f.dataset.form === 'send-nft';
        // Pay (oysbio.com, mail storage): the reviewed payment, re-quoted if the network moved; sent through the same path as Send
        if (!nft && view.pay) {
          const p = view.pay, mail = p.kind === 'mail';
          if (mail && (st.network.key !== MAIL_STORAGE.network || !same(view.to, MAIL_STORAGE.to) || view.amount !== MAIL_STORAGE.price)) throw new Error('Mail storage is paid on OysBio Mainnet. Go back to Pay and start again.');
          if (!mail && !payContractOf(st.network.id)) throw new Error(`Payments to ${PAY_SITE} are not open on ${st.network.name}.`);
          const amt = coinAmount(view.amount, st.network.symbol);
          if (amt.error) throw new Error(amt.error);
          const args = { to: view.to, amount: view.amount, network: st.network.key, ...(mail ? {} : { pay: { ref: p.ref, product: p.product } }) };
          if (!view.quote || view.net !== st.network.key) {
            const quote = await call('quote', args);
            view = { ...view, quote, net: args.network };
            note = null;
            return render();
          }
          if (!view.quote.enough) throw new Error(`Not enough ${st.network.symbol} in this account for the amount plus the fee.`);
          busy = true;
          await render();
          let r;
          try { r = await call('send', { from: shown(), ...args, network: view.net, maxFee: view.quote.maxFee }); } catch (e2) { view.quote = null; throw e2; } finally { busy = false; }
          const n = netOf(view.net) || st.network;
          pf = null; feed = null; tot = null;
          actLooks = 12;
          return go('payDone', { done: { kind: p.kind, plan: p.plan || '', code: p.code || '', ref: p.ref || '', amount: view.amount, symbol: n.symbol, to: view.to, hash: r.hash, net: view.net, explorer: n.explorer || '', state: 'pending' } });
        }
        // what was typed survives an error: fail() draws the screen again from view
        if (!nft && !view.quote) view = { ...view, to: v.to, amount: v.amount, asset: v.asset || '', src: v.src || view.src, toName: '' };
        // a wallet name on Send: the contract's address for it now; the review shows both and "name verified on chain"
        let toName = '';
        if (!nft && typeof v.to === 'string' && !/^0x/i.test(v.to.trim()) && recipientKind(v.to).kind === 'name') {
          if (!nmOn()) throw new Error('Wallet names are not on this network. Use the 0x address.');
          const r = await call('nameResolve', { name: recipientKind(v.to).name });
          if (same(r.address, shown())) throw new Error(`${r.name} is the account you are sending from.`);
          toName = r.name; v.to = r.address;
        } else if (!nft && view.toName && same(v.to, view.to)) toName = view.toName;
        view = { ...view, toName };
        const multi = nft && view.nft.kind === 'ERC-1155';
        const args = nft ? { to: v.to, nft: view.nft.token, tokenId: view.nft.tokenId, kind: view.nft.kind, amount: multi ? v.amount : undefined, network: st.network.key } : { to: v.to, amount: v.amount, token: v.asset || undefined, network: st.network.key };
        // OYS with a quantum vault on this network: one payment from the combined balance (0.10.8)
        // a payment INTO the vault is the plain transfer from the account it always was (adding to the vault stays explicit)
        const combined = !nft && !v.asset && !!withVault() && !same(v.to, withVault().vaultAddress);
        const src = combined ? v.src || view.src || 'auto' : '';
        if (!view.quote || view.net !== st.network.key || view.to !== v.to || ((!nft || multi) && view.amount !== v.amount) || (!nft && (view.asset || '') !== (v.asset || '')) || !!view.quote.split !== combined || (combined && view.quote.mode !== src)) {
          const quote = combined ? await call('quoteTotal', { from: shown(), to: v.to, amount: v.amount, network: st.network.key, mode: src }) : await call('quote', args);
          view = { ...view, to: v.to, amount: v.amount, asset: v.asset || '', src: src || view.src, quote, net: args.network };
          note = null;
          return render();
        }
        busy = true;
        await render();
        // signed only on the network of the review: the wallet refuses if a site switched it since
        let r;
        const q = view.quote;
        if (q.split) {
          try {
            r = await call('sendTotal', { from: shown(), to: view.to, amount: view.amount, network: view.net, mode: q.mode, fromAccount: q.fromAccount, fromVault: q.fromVault, vault: q.vault, maxFee: q.maxFee, vaultMaxFee: q.vaultMaxFee });
          } catch (e) { view.quote = null; throw e; }
          busy = false;
          pf = null; feed = null; tot = null;
          tab = 'activity';
          await go('home');
          const hs = [r.vault && r.vault.hash ? `vault ${short(r.vault.hash)}` : '', r.account && r.account.hash ? `account ${short(r.account.hash)}` : ''].filter(Boolean).join(', ');
          note = r.stopped ? { kind: 'bad', text: `The vault part failed inside the vault (${short(r.vault.hash)}); its coins stayed there. The account part was not sent.` }
            : r.accountError ? { kind: 'bad', text: `The vault part was sent (${short(r.vault.hash)}). The account part was not: ${r.accountError}` }
              : { kind: 'ok', text: `Sent to the network, pending: ${hs}` };
          actLooks = 12;
          return render();
        }
        try { r = await call('send', { from: shown(), ...args, network: view.net, maxFee: view.quote.maxFee }); } catch (e) { view.quote = null; throw e; }
        busy = false;
        pf = null; feed = null; tot = null;
        tab = 'activity';
        await go('home');
        note = { kind: 'ok', text: `Sent to the network. Transaction ${short(r.hash)} is pending.`, hash: r.hash };
        actLooks = 12;
        return render();
      }
    }
  } catch (err) {
    return fail(err);
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  // the switch Pay asked for and the user agreed to (payNet): Pay goes on by itself on the new network
  if (area === 'local' && changes.network && paySwitch) {
    const nv = changes.network.newValue, key = nv && typeof nv === 'object' ? nv.key : nv;
    if (key === paySwitch) { paySwitch = ''; if (Object.keys(changes).length === 1) return; }
    paySwitch = '';
  }
  if (area === 'session' && changes.vault && changes.vault.newValue === undefined) {
    // the wallet was locked (its timer, or another window): what was read is dropped and the screen asks for the password
    privReset();
    pf = null; feed = null; note = null;
    if (st && st.unlocked) { view = { name: 'home' }; render().catch(() => {}); }
  } else if (area === 'session' && changes.pending && !busy) render().catch(() => {});
  // a site switched the network while a confirmation is open: draw it again, so it says so
  else if (area === 'local' && changes.network && !busy && app.dataset.screen === 'approve') render().catch(() => {});
  // another account was picked in another window: the request is drawn again with the account that would answer it
  else if (area === 'local' && changes.selected && !busy && app.dataset.screen === 'approve') { heldId = null; feeShown = { id: null, maxFee: null }; render().catch(() => {}); }
  // ... or anywhere else in the wallet (a connected site may switch it at any time): drop what was reviewed for the
  // old network and draw the screen again for the new one, so the network shown is always the one used. The recipient and amount
  // typed on Send stay; tokens picked for the old network do not.
  else if (area === 'local' && changes.network && !busy && view && app.dataset.screen !== 'approve') {
    const was = view.quote || view.q || (isPrivate(view.name) && view.plan);
    const form = document.querySelector('form[data-form="send"], form[data-form="swap"]');
    if (form) {
      const fd = new FormData(form);
      if (form.dataset.form === 'send' && typeof fd.get('to') === 'string') view = { ...view, to: fd.get('to') };
      if (typeof fd.get('amount') === 'string') view = { ...view, amount: fd.get('amount') };
    }
    view = { ...view, quote: null, q: null, net: null, approvals: null, asset: '', from: '', toName: '', ...(view.name === 'swap' ? { to: '' } : {}) };
    // a wallet name belongs to the registry of a network: the name step starts again on the new one
    if (['pickName', 'nameDone', 'names', 'nameTransfer'].includes(view.name)) view = { name: view.first ? 'home' : 'accounts' };
    // an NFT or a token being added belongs to the old network: back to the home screen, as when the user switches
    if (['nft', 'addToken'].includes(view.name)) view = { name: 'home' };
    // the vault belongs to a network: its screen is read again for the new one
    if (['quantum', 'quantumSend'].includes(view.name)) view = { name: 'quantum' };
    // what was reviewed or read for the private balance belongs to the Testnet
    if (isPrivate(view.name)) view = { name: 'private' };
    // a Pay payment belongs to its network (pinned contract, fee vault): back to Pay; the scanner tab stays the scanner
    if (view.pay || ['payOys', 'payMail', 'payNet'].includes(view.name)) view = { name: tabView === 'payScan' ? 'payScan' : 'pay' };
    if (view.name === 'receive' && view.req) view = { name: 'receive' };
    if (was) note = { kind: 'bad', text: 'The network changed while you were reviewing. Check the network and review again.' };
    if (view.name === 'approvals') go('approvals').catch(() => {});
    else render().catch(() => {});
  }
  // the alarm of the minute read a receipt while the list is shown (0.10.20): the entry says so without a new screen
  else if (area === 'local' && changes.activity && st && st.unlocked && st.network && !busy && view && view.name === 'home') {
    st.activity = (changes.activity.newValue || []).filter((t) => t.network === st.network.key);
    paintActivity();
  }
});

// Closed on Private or Chat and opened again within ten minutes: the wallet opens there again (0.10.0). Back on that page forgets it.
// Not while a site waits for an answer, and not while the wallet is locked: those screens come first.
// A "New email" alert opened the wallet: its Email screen first (0.10.21).
const fromMail = inTab || approveMode ? false : await mailUi.fromAlert();
if (fromMail) view = { name: 'mail' };
const opened = inTab || approveMode || fromMail ? {} : await chrome.storage.session.get(inPanel ? 'insidePanel' : 'inside').then((o) => ({ inside: o[inPanel ? 'insidePanel' : 'inside'] })).catch(() => ({}));
const first = opened.inside && Date.now() - opened.inside.at < 10 * 60_000 ? await call('state').catch(() => null) : null;
if (first && first.unlocked && !first.pending.length) inside(opened.inside.view, opened.inside.net);
else render().catch(fail);
