# OysBio Wallet

[![CI](https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS/actions/workflows/ci.yml/badge.svg)](https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The browser wallet for **OYS BIO CHAIN**: hold OYS, tokens and NFTs in one or several wallets, and sign in to OysBio
apps. The same wallet holds coins and tokens on Ethereum, Base, Arbitrum, Optimism, BNB Chain, Robinhood Chain and any
EVM network you add. Before you approve anything, the wallet tells you what it does. A Manifest V3 extension for Chrome, Edge and
Brave. Website: [wallet.oys.bio](https://wallet.oys.bio)

> **Early release.** It has passed our own tests but not yet an independent security review. Use it on the Testnet
> and with small amounts for now.

## Download

| Version | File | SHA-256 |
| --- | --- | --- |
| 0.7.0 (current) | [download/oysbio-wallet-0.7.0.zip](download/oysbio-wallet-0.7.0.zip) (352 KB) | `f9733e8820b2fac1bbd1095ffdc085a3f1310bb463b5e8e909f904a261d6b3b5` |
| 0.6.3 | [download/oysbio-wallet-0.6.3.zip](download/oysbio-wallet-0.6.3.zip) (348 KB) | `ca1a721f95421ca01fb7853b6130115058427353ae4041beb2c4162cbb2cfb5e` |
| 0.6.1 | [download/oysbio-wallet-0.6.1.zip](download/oysbio-wallet-0.6.1.zip) (305 KB) | `94f2f3e1dd3f8cb9918c19c38aec76cb42ce6dbb48f8d87bd9a30d505a5303e4` |
| 0.6.0 | [download/oysbio-wallet-0.6.0.zip](download/oysbio-wallet-0.6.0.zip) (304 KB) | `207f3d2d6543f97bd6472a19a85dcf1d35a54af77b066611dde7a10ecd91d50d` |
| 0.5.0 | [download/oysbio-wallet-0.5.0.zip](download/oysbio-wallet-0.5.0.zip) (288 KB) | `4f2943d1fda93380ba6339b903f1e9dd558f3c8a830a355ec1cd509b58e4e547` |
| 0.4.0 | [download/oysbio-wallet-0.4.0.zip](download/oysbio-wallet-0.4.0.zip) (284 KB) | `f9a2115aee5b5ff8c1f40da57cc5fe9a048a27a9141836f08dd2173e469893c2` |
| 0.3.4 | [download/oysbio-wallet-0.3.4.zip](download/oysbio-wallet-0.3.4.zip) (278 KB) | `df2e1567e872ecd8dbdc9241d3227351e5c84609837a0740ae3638a11cc4903c` |

Versions 0.5.0 to 0.6.2 should be updated to 0.6.3 or later: in them a connected site could move the wallet to another network
while a confirmation was open, and the approved transaction was sent there.

The current version is the same file as on [wallet.oys.bio](https://wallet.oys.bio). Check the hash before you install:

```bash
sha256sum oysbio-wallet-0.7.0.zip                 # Linux
shasum -a 256 oysbio-wallet-0.7.0.zip             # macOS
certutil -hashfile oysbio-wallet-0.7.0.zip SHA256 # Windows
```

## Install

The wallet is not in the Chrome Web Store yet. Until it is, you load it yourself:

1. Download the ZIP and unzip it into a folder you will keep, for example `Documents\OysBio Wallet`.
2. Open `chrome://extensions` (Chrome, Brave) or `edge://extensions` (Edge).
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and choose the unzipped folder.
5. Click the OysBio Wallet icon. Create a wallet (set a password, write the 12 words on paper), or choose
   **I already have a wallet** and use a recovery phrase, a private key or a keystore file (JSON).

**Updating.** A wallet loaded this way does not update itself. To install a new version and keep your wallet, unzip
the new version over the same folder and click the reload button of OysBio Wallet on the extensions page. A wallet
loaded from a different folder is a separate extension with its own, empty storage.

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
| `download/` | Released packages with their SHA-256 |
| `.github/` | CI, and the Chrome Web Store release: a pushed tag `v<version>` runs the tests, builds the store package and submits it for review (`workflows/publish-chrome-web-store.yml`, `scripts/cws-publish.mjs`) |

## Reporting a vulnerability

Please do not open a public issue. See [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). The Host Grotesk font (`src/fonts/`) is under the SIL Open Font License 1.1
([OFL.txt](src/fonts/OFL.txt)). The OYS BIO CHAIN name and logo are trademarks of OysBio and are not covered by the MIT
licence.
