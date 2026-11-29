import { defineChain } from 'viem';

// dex: the OysBio DeFi contracts this wallet trusts on each network (router, factory, WOYS) and the app's address.
// They are fixed here on purpose: the wallet refuses an explorer that names other contracts.
export const NETWORKS = {
  mainnet: {
    key: 'mainnet', id: 69797, name: 'OysBio Chain', symbol: 'OYS', rpc: 'https://rpc.oys.bio', explorer: 'https://explorer.oys.bio', testnet: false,
    dex: {
      app: 'https://app.oys.bio',
      router: '0xee7d7d1f9e854e1ac15b91ace9d2813668f58a97',
      factory: '0x3ed545a930d65ba843368bbf74c6e39ab4bcdf6d',
      woys: '0x1d67ee9fabd68cc2a9968073f8c2544cde8a3643',
    },
  },
  testnet: {
    key: 'testnet', id: 69798, name: 'OysBio Chain Testnet', symbol: 'tOYS', rpc: 'https://testnet-rpc.oys.bio', explorer: 'https://explorer-testnet.oys.bio', testnet: true,
    dex: {
      app: 'https://app.oys.bio/testnet',
      router: '0xe685e20e8565891f4dd34823c32005df10e7b945',
      factory: '0xec114530621ac2028cf0d5037d96303e251b604c',
      woys: '0x8c26420dc686bd3cc5fc721cf681a7d67e61cc68',
    },
  },
};

export const networkById = (id) => Object.values(NETWORKS).find((n) => n.id === Number(id)) || null;
export const chainHex = (n) => '0x' + n.id.toString(16);

export const chainOf = (n) =>
  defineChain({
    id: n.id, name: n.name, nativeCurrency: { name: n.symbol, symbol: n.symbol, decimals: 18 },
    rpcUrls: { default: { http: [n.rpc] } }, blockExplorers: { default: { name: 'OysBio Explorer', url: n.explorer } }, testnet: n.testnet,
  });
