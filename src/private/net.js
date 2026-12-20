// The network of this page: ?net=testnet or the Mainnet. The page has its own network and does not change the one the wallet is on.
import { reactive } from 'vue';

const NETS = {
  mainnet: { key: 'mainnet', chainId: 69797, name: 'OysBio Chain', symbol: 'OYS', explorer: 'https://explorer.oys.bio' },
  testnet: { key: 'testnet', chainId: 69798, name: 'OysBio Testnet', symbol: 'tOYS', explorer: 'https://explorer-testnet.oys.bio' },
};
export const NET = NETS[new URLSearchParams(location.search).get('net')] || NETS.mainnet;
export const net = reactive({ key: NET.key, path: '' });
export const apiBase = () => `${NET.explorer}/api`;
export const explorerHref = (p = '/') => NET.explorer + p;
