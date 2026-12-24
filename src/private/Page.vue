<script setup>
// The pages inside OysBio Wallet: the screens of app.oys.bio/shielded and app.oys.bio/chat in the extension itself, without a website in
// between. Since 0.10.0 they open in the wallet's own window (?in=popup), with Back to the wallet, Private | Chat and the network at the top;
// a long piece of work can go on in Chrome's side panel (?in=panel), which stays open while other tabs are used. Without ?in, a tab (0.9).
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { getAddress } from 'viem';
import Shielded from './app/pages/Shielded.vue';
import Chat from './app/pages/Chat.vue';
import { NET, VIEW, MODE, pageHref } from './net.js';
import { store } from './store.js';
import { mayLeave } from './parts.js';
import { wallet, question, answer, unlock, readState, follow, stay, ui } from './wallet.js';
import { pinContract, pinNames } from './app/lib/chat-client.js';
import { NAMES } from '../core/names-net.js';

// the chat contract of this network from the wallet's own list: the key a message is locked with is checked against it (chat-client.js)
pinContract(NET.chat);
// the Names contract of this network from the same list as the wallet's Names screen (core/names-net.js): an OysBio name typed as
// a chat recipient (0.10.16) is read with addressOf() through the wallet's own node, not taken from the explorer's answer
pinNames((NAMES[NET.key] || {}).contract);

const password = ref(''), ready = ref(false), sideNote = ref('');
const other = NET.key === 'mainnet' ? { net: 'testnet', name: 'Testnet' } : { net: 'mainnet', name: 'OysBio Chain' };
const short = (a) => { if (!a) return ''; let c = a; try { c = getAddress(a); } catch {} return `${c.slice(0, 6)}…${c.slice(-4)}`; }; // checksummed, as in the popup
const inWallet = MODE !== 'tab';
const canSide = MODE === 'popup' && !!(globalThis.chrome && chrome.sidePanel && chrome.sidePanel.open);
async function open() { const p = password.value; password.value = ''; await unlock(p); }
// where the wallet opens next time: this screen, for a while after it was last used (popup.js)
const MARK = MODE === 'panel' ? 'insidePanel' : 'inside'; // the popup and the side panel each remember their own page
const remember = () => { if (MODE === 'popup' || MODE === 'panel') chrome.storage.session.set({ [MARK]: { view: VIEW, net: NET.key, at: Date.now() } }).catch(() => {}); };
function go(href) { if (mayLeave()) location.assign(href); }
async function home() {
  if (!mayLeave()) return;
  await chrome.storage.session.remove(MARK).catch(() => {});
  location.assign(MODE === 'panel' ? 'popup.html?in=panel' : 'popup.html');
}
// the side panel opens on a click only, so the window it belongs to is known before
let windowId = null;
function toSide() {
  if (!mayLeave()) return; // WP1: the window closes after this; a list being paid keeps its guard
  sideNote.value = '';
  if (windowId === null) { sideNote.value = 'This browser did not tell which window to open the side panel in.'; return; }
  chrome.sidePanel.open({ windowId }).then(() => window.close(), () => { sideNote.value = 'This browser could not open the side panel. Keep this window open instead.'; });
}
// what came in for this screen is read when it is open
let reading = null;
const seen = () => { if (!document.hidden) ui('inboxRead', { network: NET.key, view: VIEW }).catch(() => {}); };
// Chat inside the wallet opens by itself while the wallet is unlocked: the wallet signs the fixed text of the chat keys for
// its own page without a question (background ctText), so Open chat would only be one more click, also after a notification.
// Once per page, for 20 seconds; a locked wallet waits for the button, and publishing a key (a transaction) is never pressed.
function openChatOnce() {
  if (!inWallet || VIEW !== 'chat') return;
  const end = Date.now() + 20_000;
  const t = setInterval(() => {
    if (!wallet.unlocked || !wallet.account || Date.now() > end || document.querySelector('[data-test="chat-to"]')) return clearInterval(t);
    const b = document.querySelector('[data-test="chat-open"]');
    if (b && !b.disabled) { clearInterval(t); b.click(); }
  }, 150);
}
onMounted(async () => {
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { stay(); remember(); }, { passive: true });
  follow();
  remember();
  if (canSide) {
    chrome.windows.getCurrent().then((w) => { windowId = w.id; }).catch(() => {});
    chrome.sidePanel.setOptions({ path: pageHref({ mode: 'panel' }), enabled: true }).catch(() => {});
  }
  await readState().catch(() => {});
  ready.value = true;
  openChatOnce();
  seen();
  reading = setInterval(seen, 30_000);
});
onBeforeUnmount(() => clearInterval(reading));
</script>

<template>
  <template v-if="inWallet">
    <header class="iw-top" data-test="iw-top">
      <button class="iw-ic" type="button" aria-label="Back to the wallet" title="Back to the wallet" data-test="iw-back" @click="home">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
      <nav class="iw-tabs" aria-label="Screens">
        <a :href="pageHref({ view: 'private' })" :aria-current="VIEW === 'private' ? 'page' : null" data-test="iw-private" @click.prevent="VIEW !== 'private' && go(pageHref({ view: 'private' }))">Private</a>
        <a :href="pageHref({ view: 'chat' })" :aria-current="VIEW === 'chat' ? 'page' : null" data-test="iw-chat" @click.prevent="VIEW !== 'chat' && go(pageHref({ view: 'chat' }))">Chat</a>
      </nav>
      <a class="iw-net" :href="pageHref({ net: other.net })" :title="`Switch to ${other.name}`" data-test="iw-net" @click.prevent="go(pageHref({ net: other.net }))"><i :class="NET.key" />{{ NET.short }}</a>
      <button v-if="canSide" class="iw-ic" type="button" aria-label="Keep open at the side" title="Keep open at the side: it goes on while you use other tabs" data-test="iw-side" @click="toSide">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM14 5v14M16.5 9h1.5M16.5 12h1.5" /></svg>
      </button>
    </header>
    <p v-if="sideNote" class="iw-note" role="status">{{ sideNote }}</p>
    <p class="iw-who" data-test="pw-account">{{ wallet.account ? `${wallet.name} · ${short(wallet.account)}` : wallet.exists ? 'The wallet is locked' : 'No wallet yet' }}</p>
    <!-- the long explanations are hidden in the wallet (style below); this one line of what matters stays -->
    <p v-if="VIEW === 'private'" class="iw-facts" data-test="iw-facts">Cannot be undone. Validators together control the vault. Same amounts in and out can be linked.</p>
    <main class="iw-main" data-test="iw-main"><template v-if="ready"><Chat v-if="VIEW === 'chat'" /><Shielded v-else /></template></main>
  </template>
  <template v-else>
    <div class="sky" aria-hidden="true"><div class="sky-dots" /></div>
    <header class="pw-top">
      <span class="pw-brand"><img src="icons/icon-48.png" alt="" width="30" height="30"><b>OysBio Wallet</b></span>
      <span class="pw-right">
        <span class="pw-net" data-test="pw-net">{{ NET.name }}</span>
        <a class="pw-switch" :href="pageHref({ net: other.net })" data-test="pw-switch">Switch to {{ other.name }}</a>
        <a class="pw-switch" :href="pageHref({ view: VIEW === 'chat' ? 'private' : 'chat' })" data-test="pw-view">{{ VIEW === 'chat' ? 'Private transfers' : 'Chat' }}</a>
        <span class="pw-acct" data-test="pw-account">{{ wallet.account ? `${wallet.name} · ${short(wallet.account)}` : wallet.exists ? 'Locked' : 'No wallet yet' }}</span>
      </span>
    </header>
    <main><template v-if="ready"><Chat v-if="VIEW === 'chat'" /><Shielded v-else /></template></main>
    <p class="pw-foot">Switch accounts in the wallet window.</p>
  </template>
  <div v-if="question.open" class="pw-veil" @keydown.esc="answer(null)">
    <form v-if="question.open.kind === 'unlock'" class="card pw-ask" role="dialog" aria-modal="true" aria-label="Unlock OysBio Wallet" data-test="pw-unlock" @submit.prevent="open">
      <h2>Unlock OysBio Wallet</h2>
      <label for="pw-pass">Password</label>
      <input id="pw-pass" v-model="password" type="password" autocomplete="current-password" autofocus :disabled="question.busy">
      <p v-if="question.error" class="pw-bad" role="alert">{{ question.error }}</p>
      <div class="pw-acts"><button class="btn" type="button" @click="answer(null)">Cancel</button><button class="btn primary" type="submit" :disabled="question.busy || !password">{{ question.busy ? 'Opening…' : 'Unlock' }}</button></div>
    </form>
    <div v-else class="card pw-ask" role="dialog" aria-modal="true" :aria-label="question.open.title" data-test="pw-confirm">
      <h2>{{ question.open.title }}</h2>
      <dl><template v-for="[k, v] in question.open.lines" :key="k"><dt>{{ k }}</dt><dd>{{ v }}</dd></template></dl>
      <p>{{ question.open.note }}</p>
      <div class="pw-acts"><button class="btn" type="button" data-test="pw-no" @click="answer(null)">Cancel</button><button class="btn primary" type="button" data-test="pw-yes" @click="answer(true)">{{ question.open.action }}</button></div>
    </div>
  </div>
  <div v-if="store.note" class="pw-note" role="status">{{ store.note }}</div>
</template>

<style>
@font-face { font-family: 'Host Grotesk'; src: url('fonts/HostGrotesk.woff2') format('woff2'); font-weight: 300 800; font-display: swap; }
.pw-top { position: relative; z-index: 2; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 24px; max-width: 1240px; margin: 0 auto; padding: 22px 24px 0; }
.pw-brand, .pw-right { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; }
.pw-brand b { font: 500 16px var(--sans); color: var(--t1); }
.pw-net, .pw-acct { font: 500 12px var(--mono); color: var(--t2); }
.pw-switch { font: 500 13px var(--sans); color: var(--t1); text-decoration: underline; text-underline-offset: 3px; padding: 10px 0; }
.pw-foot { position: relative; max-width: 1240px; margin: 0 auto; padding: 0 24px 48px; font: 400 13px/1.6 var(--sans); color: var(--t3); }
.pw-veil { position: fixed; inset: 0; z-index: 50; display: grid; place-items: center; padding: 20px; background: rgba(2, 12, 11, .78); }
.pw-ask { width: min(460px, 100%); padding: 28px; display: grid; gap: 14px; background: #0a2522; }
.pw-ask h2 { margin: 0; font: 500 24px/1.2 var(--display); letter-spacing: -.03em; color: var(--t1); }
.pw-ask label, .pw-ask dt { font: 500 12px var(--sans); color: var(--t3); }
.pw-ask input { width: 100%; height: 48px; padding: 0 14px; border-radius: 12px; border: 1px solid var(--hair-2); background: rgba(0, 0, 0, .25); color: var(--t1); font: 400 16px var(--sans); }
.pw-ask dl { display: grid; grid-template-columns: max-content 1fr; gap: 10px 18px; margin: 0; }
.pw-ask dd { margin: 0; text-align: right; overflow-wrap: anywhere; font: 500 13.5px/1.5 var(--sans); color: var(--t1); }
.pw-ask p { margin: 0; font: 400 13.5px/1.6 var(--sans); color: var(--t2); }
.pw-ask .pw-bad { color: #ffb4a3; }
.pw-acts { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 4px; }
.pw-acts .btn { justify-content: center; min-height: 46px; }
.pw-note { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 60; padding: 10px 18px; border-radius: 999px; background: #e9f3ee; color: #062320; font: 500 13px var(--sans); }

/* ---- inside the wallet: its window (380 by 580, as popup.css) or the side panel ---- */
html.in-popup, html.in-popup body { width: 380px; height: 580px; overflow: hidden; }
html.in-panel, html.in-panel body { height: 100vh; overflow: hidden; }
html.inwallet body { margin: 0; display: flex; flex-direction: column; background: radial-gradient(120% 70% at 50% -10%, #0e3a35 0%, #072421 55%, #041815 100%); }
html.inwallet #app { display: flex; flex-direction: column; height: 100%; min-height: 0; }
.iw-top { flex: none; display: flex; align-items: center; gap: 8px; padding: 10px 12px 8px; border-bottom: 1px solid var(--hair); }
.iw-ic { flex: none; width: 36px; height: 36px; display: grid; place-items: center; border-radius: 12px; border: 1px solid var(--hair-2); background: rgba(232, 246, 236, .04); color: var(--t1); cursor: pointer; }
.iw-ic:hover { background: rgba(232, 246, 236, .09); }
.iw-ic:focus-visible, .iw-tabs a:focus-visible, .iw-net:focus-visible { outline: 2px solid #b6f36a; outline-offset: 2px; }
.iw-ic svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.iw-logo { flex: none; border-radius: 8px; }
.iw-tabs { flex: 1; min-width: 0; display: grid; grid-template-columns: 1fr 1fr; padding: 3px; border-radius: 12px; background: rgba(0, 0, 0, .28); border: 1px solid var(--hair); }
.iw-tabs a { display: grid; place-items: center; height: 30px; border-radius: 9px; font: 500 13px var(--sans); color: var(--t2); text-decoration: none; }
.iw-tabs a[aria-current='page'] { background: #e9f3ee; color: #062320; }
.iw-net { flex: none; display: inline-flex; align-items: center; gap: 6px; height: 36px; padding: 0 10px; border-radius: 12px; border: 1px solid var(--hair-2); font: 500 12px var(--sans); color: var(--t1); text-decoration: none; }
.iw-net i { width: 7px; height: 7px; border-radius: 50%; background: #b6f36a; }
.iw-net i.testnet { background: #f2c66d; }
.iw-who { flex: none; margin: 0; padding: 6px 14px 0; font: 500 11.5px var(--mono); color: var(--t3); }
.iw-note { flex: none; margin: 6px 12px 0; font: 400 12px/1.5 var(--sans); color: #f2c66d; }
.iw-facts { flex: none; margin: 6px 14px 0; font: 400 11.5px/1.45 var(--sans); color: var(--t2); }
.iw-main { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; scrollbar-color: rgba(214, 236, 226, .2) transparent; padding-bottom: 18px; }
html.inwallet .sky, html.inwallet .page-head { display: none; }
html.inwallet .wrap { padding-left: 12px; padding-right: 12px; }
html.inwallet .pw-ask { padding: 20px; gap: 12px; }
html.inwallet .pw-ask h2 { font-size: 20px; }
html.inwallet .pw-veil { padding: 12px; }
html.in-popup .notice { font-size: 12.5px; line-height: 1.5; padding: 10px 13px; }
html.in-popup .sh-acts h2 { font-size: 22px; }
html.in-popup .sh-acts dd { font-size: 13px; }
html.inwallet .pw-note { bottom: 16px; }
/* the wallet keeps it short (0.10.7): the long explanations stay on app.oys.bio, the warnings stay here */
html.oyswallet .sh-more, html.oyswallet [data-test="sh-signed"] .sh-res > p, html.oyswallet .ct-facts { display: none; }
/* Chat's line under the quick send stays: plain public text, kept forever, a network fee */
html.oyswallet .ct-open { grid-template-columns: minmax(0, 1fr); }
</style>
