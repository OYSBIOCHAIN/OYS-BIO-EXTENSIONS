import { defineChain } from 'viem';

export const NETWORKS = {
  mainnet: { key: 'mainnet', id: 69797, name: 'OysBio Chain', symbol: 'OYS', rpc: 'https://rpc.oys.bio', explorer: 'https://explorer.oys.bio', testnet: false },
  testnet: { key: 'testnet', id: 69798, name: 'OysBio Chain Testnet', symbol: 'tOYS', rpc: 'https://testnet-rpc.oys.bio', explorer: 'https://explorer-testnet.oys.bio', testnet: true },
};

export const networkById = (id) => Object.values(NETWORKS).find((n) => n.id === Number(id)) || null;
export const chainHex = (n) => '0x' + n.id.toString(16);

export const chainOf = (n) =>
  defineChain({
    id: n.id, name: n.name, nativeCurrency: { name: n.symbol, symbol: n.symbol, decimals: 18 },
    rpcUrls: { default: { http: [n.rpc] } }, blockExplorers: { default: { name: 'OysBio Explorer', url: n.explorer } }, testnet: n.testnet,
  });
