// What the page of the app takes from its store.
import { reactive } from 'vue';
import { NET } from './net.js';

export const store = reactive({ stats: { network: NET }, note: '' });
export const loadStats = async () => store.stats;
export const isTestnet = () => NET.key === 'testnet';
export const sym = () => NET.symbol;
let timer = null;
export async function copy(text) {
  try { await navigator.clipboard.writeText(text); store.note = 'Copied'; } catch { store.note = 'This browser did not allow copying.'; }
  clearTimeout(timer);
  timer = setTimeout(() => { store.note = ''; }, 1600);
}
