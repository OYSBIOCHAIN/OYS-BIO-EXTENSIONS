# Quantum vault in the OysBio Wallet (0.10.8)

The vault is a contract (OysBioQuantumVault 0.1.1) that only moves funds with a one-time hash-based signature. The
wallet makes every key from the recovery phrase and the network's genesis block. A key may sign one message only:
before it signs, the wallet checks that the key has not signed something else already, in this browser (the journal)
or anywhere else (the lookup below).

## How the lookup works

1. Pending transactions to the vault on the network (when the RPC can list them).
2. The vault's `Executed` events on the network. The search starts 64 blocks before the block where the key before
   the current one was used. Events from blocks the network does not have yet are refused.
3. The execute calls of the vault from the explorer: `GET /api/vault-calls/<vault>?from=<block>` (500 a page, with a
   `next` cursor, at most 10,000 calls). An older explorer without that list: the vault's whole transaction list
   (at most 400 pages).
4. Blocks the explorer has not read yet, straight from the network (at most 64).

The explorer must say how far it has read the chain (`indexed`, a whole number). If it does not, or it is more than 64
blocks behind, nothing is signed.

## When the check refuses

The refusal always ends with "nothing was signed": no key was used and the funds are safe. Do not try to get around
it with another wallet or a script. In order:

1. **Wait and try again.** Most refusals come from an explorer that is busy, restarting or a few blocks behind.
   Ten minutes is usually enough.
2. **Use the built-in network settings.** Under Settings, remove any custom RPC for that network: a custom RPC that
   does not list blocks or events makes the check refuse.
3. **Too many calls to the vault** ("more than 10000 vault calls" or "more than 10000 transactions"). Anyone can send
   transactions to a vault address, so a vault can be flooded on purpose. The funds stay in the vault: nobody can move
   them without your recovery phrase. You can check the key yourself, with no limit and without anyone's help:
   - run the read-only lookup script of the wallet's source against any OysBio node: your own full node, an archive
     node, or the public RPC (`https://rpc.oys.bio`, Testnet `https://testnet-rpc.oys.bio`):

         cd wallet && npm ci
         node tools/vault-lookup.mjs --rpc <node url> --vault <your vault address>

     It needs no recovery phrase and sends nothing. It reads the salt and the current key from the vault, then every
     block since that key became current (`--from <block>` to start elsewhere), and says whether the key has signed a
     transfer anywhere, mined, reverted or pending. On a public RPC a long window takes a while; your own node is faster.
   - If it found a signed transfer, sign nothing else with that key: send that same transfer first ("Send it now" on
     the vault screen, once the wallet can read the window again).
   - If the key is unused, the wallet still refuses while more than 10000 vault calls lie in the window: it signs only
     what it has checked itself. Wait, and run the script again before you try.
4. **"reported vault events from blocks it does not have"** or **"did not say how far it has read the chain"**: the
   RPC or explorer is wrong or was reset. Switch back to the built-in RPC and wait until the explorer has caught up.

Never sign with the same key twice by hand: a second signature of one key lets anyone forge a third.

## One wallet (0.10.8)

The home card shows one OYS figure: the account plus its quantum vault on the same network. A tap shows the two parts.
A vault balance that cannot be read is left out and marked "vault balance unavailable"; Testnet and Mainnet are never
added together. Send OYS takes from the account first (keeping the fees), then from the vault. When both pay, the wallet
makes two transactions and sends the vault part first: if it is refused or fails inside the vault, the account part is
not sent. The vault part goes through every check above. Nothing is ever moved into the vault by itself.
The Max chip follows the source: with Auto it offers the account plus the vault, minus the fees of both transactions
(estimated at twice the current price); with Account or Vault it offers that source only (the account always pays the
vault's fee). The percentage chips are shares of what that source holds, never more than Max.

The wallet signs no vault transfer whose call data is larger than 32 KB (contract audit SC3).

## Tests

- Unit: `node --test test/quantum.test.mjs` (lookup, refusals, journal, derivation pins).
- Browser: `node test/e2e-quantum.mjs` (read-only) and `QUANTUM_E2E=prefunded` with a test-only seed funded by
  `node test/quantum-e2e-fund.mjs <seed>` (Testnet only). Rebuild `dist` with `node build.mjs` first.
