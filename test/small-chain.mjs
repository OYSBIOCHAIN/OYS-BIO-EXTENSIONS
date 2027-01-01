// A chain in the memory for e2e-private.mjs and e2e-local.mjs where the real node is not at hand (a server that has only this folder): accounts with a
// balance and a number, plain transfers of signed transactions, a block for each. No contracts. The same answers as
// contracts/test/devchain.mjs gives to this test: { url, pub, wallets, stop() }.
import http from 'node:http';
import { createPublicClient, createWalletClient, defineChain, http as transport, keccak256, parseTransaction, recoverTransactionAddress } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const GAS = 21000n, PRICE = 10n ** 9n;
const hex = (v) => `0x${BigInt(v).toString(16)}`;
const ZERO = `0x${'00'.repeat(32)}`;

export async function startChain({ accounts = 1, port = 0, chainId = 69798 } = {}) {
  const keys = Array.from({ length: accounts }, () => generatePrivateKey());
  const books = new Map(keys.map((k) => [privateKeyToAccount(k).address.toLowerCase(), { balance: 10n ** 24n, nonce: 0 }]));
  const book = (a) => { const k = a.toLowerCase(); if (!books.has(k)) books.set(k, { balance: 0n, nonce: 0 }); return books.get(k); };
  const blocks = [], receipts = new Map();
  const mine = (txs = []) => {
    const number = blocks.length, hash = keccak256(hex(10n ** 12n + BigInt(number)));
    blocks.push({ number: hex(number), hash, parentHash: number ? blocks[number - 1].hash : ZERO, timestamp: hex(Math.floor(Date.now() / 1000)), baseFeePerGas: hex(7), gasLimit: hex(30_000_000), gasUsed: hex(GAS * BigInt(txs.length)), miner: `0x${'00'.repeat(20)}`, transactions: txs, extraData: '0x', nonce: '0x0000000000000000', difficulty: '0x1', size: '0x1', stateRoot: ZERO, uncles: [] });
    return blocks[number];
  };
  mine(); mine();
  const call = {
    eth_chainId: () => hex(chainId),
    net_version: () => String(chainId),
    eth_blockNumber: () => hex(blocks.length - 1),
    eth_getBlockByNumber: ([n]) => blocks[/^0x/.test(n) ? Number(n) : blocks.length - 1] ?? null,
    eth_getBalance: ([a]) => hex(book(a).balance),
    eth_getTransactionCount: ([a]) => hex(book(a).nonce),
    eth_getCode: () => '0x',
    eth_call: () => '0x',
    eth_gasPrice: () => hex(PRICE + 7n),
    eth_maxPriorityFeePerGas: () => hex(PRICE),
    eth_estimateGas: () => hex(GAS),
    eth_getTransactionReceipt: ([h]) => receipts.get(h) ?? null,
    async eth_sendRawTransaction([raw]) {
      const t = parseTransaction(raw), from = (await recoverTransactionAddress({ serializedTransaction: raw })).toLowerCase(), hash = keccak256(raw);
      const me = book(from), value = t.value ?? 0n, fee = GAS * PRICE;
      if (t.chainId !== chainId) throw new Error('wrong chain id');
      if ((t.nonce ?? 0) !== me.nonce) throw new Error(`nonce ${t.nonce ?? 0} instead of ${me.nonce}`);
      if (me.balance < value + fee) throw new Error('insufficient funds for gas * price + value');
      me.nonce += 1;
      me.balance -= value + fee;
      book(t.to).balance += value;
      const b = mine([hash]);
      receipts.set(hash, { transactionHash: hash, transactionIndex: '0x0', blockNumber: b.number, blockHash: b.hash, from, to: t.to.toLowerCase(), status: '0x1', gasUsed: hex(GAS), cumulativeGasUsed: hex(GAS), effectiveGasPrice: hex(PRICE), logs: [], logsBloom: `0x${'00'.repeat(256)}`, contractAddress: null, type: '0x2' });
      return hash;
    },
  };
  const answer = async ({ id, method, params = [] }) => {
    try {
      if (!Object.hasOwn(call, method)) return { jsonrpc: '2.0', id, error: { code: -32601, message: `the method ${method} does not exist` } };
      return { jsonrpc: '2.0', id, result: await call[method](params) };
    } catch (e) { return { jsonrpc: '2.0', id, error: { code: -32000, message: e.message } }; }
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const q = JSON.parse(body);
    res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    res.end(JSON.stringify(Array.isArray(q) ? await Promise.all(q.map(answer)) : await answer(q)));
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}`;
  const chain = defineChain({ id: chainId, name: 'OysBio test chain', nativeCurrency: { name: 'OYS', symbol: 'OYS', decimals: 18 }, rpcUrls: { default: { http: [url] } } });
  return {
    url, chain, keys,
    pub: createPublicClient({ chain, transport: transport(url), pollingInterval: 100 }),
    wallets: keys.map((k) => createWalletClient({ account: privateKeyToAccount(k), chain, transport: transport(url) })),
    async stop() { server.closeAllConnections(); await new Promise((r) => server.close(r)); },
  };
}
