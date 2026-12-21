// The network and the screen of this page: ?net=testnet or the Mainnet, ?view=chat or the private balance, and where it is shown:
// ?in=popup (the wallet's own window, 0.10.0), ?in=panel (Chrome's side panel) or, without it, a tab (the links of 0.9). The page has its
// own network and does not change the one the wallet is on.
import { reactive } from 'vue';

const NETS = {
  mainnet: { key: 'mainnet', chainId: 69797, name: 'OysBio Chain', short: 'Mainnet', symbol: 'OYS', explorer: 'https://explorer.oys.bio', app: 'https://app.oys.bio', chat: '0x577560e8de875c80d0cc69f85d147a380377fd68' },
  testnet: { key: 'testnet', chainId: 69798, name: 'OysBio Testnet', short: 'Testnet', symbol: 'tOYS', explorer: 'https://explorer-testnet.oys.bio', app: 'https://app.oys.bio/testnet', chat: '0x19e974916bc8fc45df746afd141d7ebbd6b2a4bc' },
};
const Q = new URLSearchParams(location.search);
export const NET = NETS[Q.get('net')] || NETS.mainnet;
export const VIEW = Q.get('view') === 'chat' ? 'chat' : 'private';
export const MODE = Q.get('in') === 'popup' || Q.get('in') === 'panel' ? Q.get('in') : 'tab';
export const net = reactive({ key: NET.key, path: '' });
export const apiBase = () => `${NET.explorer}/api`;
export const explorerHref = (p = '/') => NET.explorer + p;
// this page with another screen, network or receiver: in the same place (window, panel or tab)
export const pageHref = ({ view = VIEW, net: key = NET.key, mode = MODE, to = '' } = {}) =>
  `app.html?view=${view}&net=${key}${mode === 'tab' ? '' : `&in=${mode}`}${/^0x[0-9a-fA-F]{40}$/.test(to) ? `&to=${to.toLowerCase()}` : ''}`;
// the app's pages; its chat is the one inside the wallet
export const appHref = (p = '/') => (p === '/chat' ? pageHref({ view: 'chat' }) : NET.app + p);
