# OysBio Wallet

[![CI](https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS/actions/workflows/ci.yml/badge.svg)](https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The browser wallet for **OYS BIO CHAIN**: hold OYS, tokens and NFTs in one or several wallets, and sign in to OysBio
apps. The same wallet holds coins and tokens on Ethereum, Base, Arbitrum, Optimism, BNB Chain, Robinhood Chain and any
EVM network you add. Before you approve anything, the wallet tells you what it does. A Manifest V3 extension for Chrome, Edge and
Brave. Website: [wallet.oys.bio](https://wallet.oys.bio)

> **Early release.** It has passed our own tests but not yet an independent security review. Use it on the Testnet
> and with small amounts for now.

## Install

Install OysBio Wallet from the **[Chrome Web Store](https://chromewebstore.google.com/detail/oysbio-wallet/ehlhmoebnkcbjifpooeaalihnacjoodc)** (offered by OYSBIO WALLET, item
`ehlhmoebnkcbjifpooeaalihnacjoodc`). It works in Chrome, Edge and Brave, and the browser keeps it up to date by itself.

1. Open the [OysBio Wallet page in the Chrome Web Store](https://chromewebstore.google.com/detail/oysbio-wallet/ehlhmoebnkcbjifpooeaalihnacjoodc) and click **Add to Chrome**.
2. Pin the wallet from the puzzle-piece menu and click its icon.
3. Create a wallet (set a password, write the 12 words on paper), or choose **I already have a wallet** and use a
   recovery phrase, a private key or a keystore file (JSON).

The wallet is no longer offered as a ZIP. Treat any ZIP download of OysBio Wallet as fake.

**Installed it from a ZIP before?** A wallet loaded with "Load unpacked" never updates itself, and it is a separate
extension from the store version, which starts empty. Write down your 12 words, install the store version, choose
**I already have a wallet**, enter your 12 words, then remove the ZIP version on `chrome://extensions`.

## What it does

- Coins, tokens and NFTs (ERC-20, ERC-721, ERC-1155) on OysBio Chain Mainnet (chain ID 69797) and Testnet (69798).
- Other networks: Ethereum (1), Base (8453), Arbitrum One (42161), OP Mainnet (10), BNB Smart Chain (56) and Robinhood
  Chain (4663) built in, and any EVM network you add. Change the RPC of any network; the wallet checks the chain ID
  with the RPC before it saves. On these networks it holds and sends the coin and the tokens you add; the token list
  found for you, NFTs, explorer history, the permissions scan and Swap are on OysBio Chain.
- Several wallets side by side, each with its own accounts, opened with one password. Create a new wallet, or bring
  one by its recovery phrase, a private key or a keystore file (the encrypted JSON file from geth, MyEtherWallet and
  others; scrypt or pbkdf2).
- Send a share of a balance (25%, 50%, 75%, Max), receive with a QR code, see incoming and outgoing activity.
- Bridge between chains inside the wallet: Relay, Across, deBridge and NEAR Intents compared by what arrives, the
  cost and the time, or privately through NEAR Intents' confidential swap. The wallet checks the router's transaction
  against the contracts built into it before it signs.
- Swap OYS and tokens through OysBio DeFi, and wrap or unwrap OYS (WOYS). The wallet uses only the router, factory
  and WOYS addresses built into it, approves a token for exactly the amount of the swap, and does not send a swap
  that would move the price by more than 15%.
- Connects to web pages (EIP-1193 and EIP-6963). Requests are explained in words before you approve them: token
  transfers, approvals, unlimited allowances and "all NFTs" permissions. Blind signing (`eth_sign`) is refused.
- Lists the permissions you gave to contracts and revokes them.

## Security model

- Recovery phrases, private keys and the password stay in the browser, encrypted with AES-256-GCM under a key derived
  from your password with PBKDF2-SHA-256 (600,000 rounds). The unlocked wallet lives only in session storage and
  locks itself after 1 minute to 4 hours, as you choose, and when the browser closes.
- A keystore file is decrypted inside the wallet with its own password; neither the file nor that password is kept.
  Its work factors are limited so that a crafted file cannot freeze the wallet.
- Permissions: `storage` and `alarms`, and host permissions for the four OysBio servers listed in
  [src/manifest.json](src/manifest.json) (Mainnet and Testnet RPC and explorers). Other networks are reached over
  HTTPS through their own RPC (the content security policy allows `connect-src https:`, and plain HTTP only to
  localhost and 127.0.0.1). No analytics, no remote code.
- To show balances and history it sends your public addresses to the OysBio servers, and on another network to that
  network's RPC (built in: PublicNode, Base, Arbitrum, Optimism, dRPC; or the one you set). See the
  [privacy policy](https://oys.bio/wallet-privacy).

## Build from source

Node.js 22.13 or later.

```bash
npm ci
npm test            # unit tests (vault, accounts, keystore files, networks and custom RPCs, manifest, swap, bridge)
npm run build       # the extension in dist/ (load it with "Load unpacked")
npm run release     # release/oysbio-wallet-<version>.zip and the Chrome Web Store package
```

| Path | Content |
| --- | --- |
| `src/` | The extension: `manifest.json`, `popup.*` (screens), `background.js` (service worker: keys, signing, RPC), `inpage.js` and `content.js` (the provider for web pages), `core/` (vault, accounts, keystore files, assets, networks, swap), icons and font |
| `test/` | Unit tests and keystore test files written by geth (a throwaway test account) |
| `.github/` | CI, and the Chrome Web Store release: a pushed tag `v<version>` runs the tests, builds the store package and submits it for review (`workflows/publish-chrome-web-store.yml`, `scripts/cws-publish.mjs`) |

## Reporting a vulnerability

Please do not open a public issue. See [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). The Host Grotesk font (`src/fonts/`) is under the SIL Open Font License 1.1
([OFL.txt](src/fonts/OFL.txt)). The OYS BIO CHAIN name and logo are trademarks of OysBio and are not covered by the MIT
licence.
