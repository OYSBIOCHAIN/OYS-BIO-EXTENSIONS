#!/usr/bin/env node
// Quantum vault lookup without limits (docs/quantum-vault.md, "When the check refuses", step 3).
// Read-only: it needs no recovery phrase, no key and no account, and it sends nothing. It reads, from any OysBio node
// you choose (your own full node, an archive node, or the public RPC), every block since the vault's current key became
// current, and says whether that key has already signed a transfer anywhere (mined, reverted or pending).
//
//   node tools/vault-lookup.mjs --rpc <url> --vault <0x address> [--from <block>] [--to <block>]
//
// --from: the first block to read. Default: 64 blocks before the block where the previous key ran (its Executed event),
//         or block 0 when the node cannot list events. --to: the last block (default: the latest).
// The salt, the current key number and its hash are read from the vault contract itself.
import { createPublicClient, http, getAddress, isAddress } from 'viem';
import { VAULT_ABI, EXECUTE_SELECTOR, LOOKUP_MARGIN, signedBy } from '../src/core/quantum.js';

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const rpc = arg('rpc');
const vaultArg = arg('vault');
if (!rpc || !/^https?:\/\//.test(rpc) || !vaultArg || !isAddress(vaultArg)) {
  console.error('Usage: node tools/vault-lookup.mjs --rpc <https://... of an OysBio node> --vault <0x vault address> [--from <block>] [--to <block>]');
  process.exit(2);
}
const vault = getAddress(vaultArg);
const c = createPublicClient({ transport: http(rpc, { retryCount: 3, timeout: 30000 }) });
const read = (functionName) => c.readContract({ address: vault, abi: VAULT_ABI, functionName });

const chainId = await c.getChainId();
const [salt, keyHash, nonce, head] = await Promise.all([read('salt'), read('keyHash'), read('nonce'), c.getBlockNumber()]);
const index = Number(nonce);
const last = arg('to') !== undefined ? BigInt(arg('to')) : head;
let from = arg('from') !== undefined ? BigInt(arg('from')) : null;
if (from == null) {
  from = 0n;
  if (index > 0) {
    // newest first, in steps the public RPC answers quickly
    const STEP = 5000n; // the public RPC answers at most 5000 blocks per event request
    console.log(`Looking for the block where key #${index - 1} ran…`);
    try {
      for (let hi = head; hi >= 0n; hi -= STEP) {
        const lo = hi >= STEP ? hi - STEP + 1n : 0n;
        const ev = await c.getContractEvents({ address: vault, abi: VAULT_ABI, eventName: 'Executed', args: { nonce: BigInt(index - 1) }, fromBlock: lo, toBlock: hi });
        if (ev.length) {
          from = ev[0].blockNumber > BigInt(LOOKUP_MARGIN) ? ev[0].blockNumber - BigInt(LOOKUP_MARGIN) : 0n;
          break;
        }
        if (lo === 0n) break;
      }
    } catch {
      from = 0n;
      console.log('This node did not list the vault events: reading from block 0 (give --from to start later).');
    }
  }
}
console.log(`Chain ${chainId}, vault ${vault}: key #${index} is current. Reading blocks ${from} to ${last} (${last - from + 1n} blocks).`);

const look = { chainId, vault, salt, index, keyHash };
const found = [];
let calls = 0;
const check = (hash, input, where) => {
  if (String(input || '').slice(0, 10).toLowerCase() !== EXECUTE_SELECTOR.toLowerCase()) return;
  calls++;
  const f = signedBy(input, look);
  if (f) found.push({ ...f, hash, where });
};
const started = Date.now();
for (let b = from; b <= last; b++) {
  const block = await c.getBlock({ blockNumber: b, includeTransactions: true });
  for (const t of block.transactions) if (t.to && getAddress(t.to) === vault) check(t.hash, t.input, `block ${b}`);
  if ((b - from) % 1000n === 999n) console.log(`  … block ${b} (${Math.round((Date.now() - started) / 1000)} s)`);
}
try {
  const pending = await c.getBlock({ blockTag: 'pending', includeTransactions: true });
  for (const t of pending.transactions) if (t.to && getAddress(t.to) === vault) check(t.hash, t.input, 'pending');
} catch { /* a node without a pending block */ }

console.log(`Vault calls read: ${calls}.`);
if (!found.length) {
  console.log(`Key #${index} has signed nothing in these blocks. It is unused as of block ${last}.`);
} else {
  for (const f of found) {
    console.log(`Key #${index} HAS SIGNED a transfer (${f.where}, transaction ${f.hash}): to ${f.to}, value ${f.value} wei, ${f.data === '0x' ? 'no call data' : `call data ${String(f.data).length / 2 - 1} bytes`}.`);
  }
  console.log('Do not sign anything else with this key. Send that same transfer first ("Send it now" in the wallet).');
}
