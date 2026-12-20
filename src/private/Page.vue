<script setup>
// The private page of OysBio Wallet: the screen of app.oys.bio/shielded inside the extension, without a website in between.
import { onMounted, ref } from 'vue';
import Shielded from './app/pages/Shielded.vue';
import { NET } from './net.js';
import { store } from './store.js';
import { wallet, question, answer, unlock, readState, follow, stay } from './wallet.js';

const password = ref(''), ready = ref(false);
const other = NET.key === 'mainnet' ? { net: 'testnet', name: 'Testnet' } : { net: 'mainnet', name: 'OysBio Chain' };
const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : '');
async function open() { const p = password.value; password.value = ''; await unlock(p); }
onMounted(async () => { for (const e of ['pointerdown', 'keydown']) addEventListener(e, stay, { passive: true }); follow(); await readState().catch(() => {}); ready.value = true; });
</script>

<template>
  <div class="sky" aria-hidden="true"><div class="sky-dots" /></div>
  <header class="pw-top">
    <span class="pw-brand"><img src="icons/icon-48.png" alt="" width="30" height="30"><b>OysBio Wallet</b></span>
    <span class="pw-right">
      <span class="pw-net" data-test="pw-net">{{ NET.name }}</span>
      <a class="pw-switch" :href="`private.html?net=${other.net}`" data-test="pw-switch">Switch to {{ other.name }}</a>
      <span class="pw-acct" data-test="pw-account">{{ wallet.account ? `${wallet.name} · ${short(wallet.account)}` : wallet.exists ? 'Locked' : 'No wallet yet' }}</span>
    </span>
  </header>
  <main><Shielded v-if="ready" /></main>
  <p class="pw-foot">To use another account, choose it in the window of OysBio Wallet. The balance of the account before it closes by itself.</p>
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
</style>
