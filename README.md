# OysBio Wallet

[![CI](https://github.com/OYSBIOCHAIN/OYS-BIO-Extension/actions/workflows/ci.yml/badge.svg)](https://github.com/OYSBIOCHAIN/OYS-BIO-Extension/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

The browser wallet for **OYS BIO CHAIN**: hold OYS, tokens and NFTs in one or several wallets, and sign in to OysBio
apps. Before you approve anything, the wallet tells you what it does. A Manifest V3 extension for Chrome, Edge and
Brave. Website: [wallet.oys.bio](https://wallet.oys.bio)

> **Early release.** It has passed our own tests but not yet an independent security review. Use it on the Testnet
> and with small amounts for now.

## Download

| Version | File | SHA-256 |
| --- | --- | --- |
| 0.4.0 (current) | [download/oysbio-wallet-0.4.0.zip](download/oysbio-wallet-0.4.0.zip) (284 KB) | `f9a2115aee5b5ff8c1f40da57cc5fe9a048a27a9141836f08dd2173e469893c2` |
| 0.3.4 | [download/oysbio-wallet-0.3.4.zip](download/oysbio-wallet-0.3.4.zip) (278 KB) | `df2e1567e872ecd8dbdc9241d3227351e5c84609837a0740ae3638a11cc4903c` |

The current version is the same file as on [wallet.oys.bio](https://wallet.oys.bio). Check the hash before you install:

```bash
sha256sum oysbio-wallet-0.4.0.zip                 # Linux
shasum -a 256 oysbio-wallet-0.4.0.zip             # macOS
certutil -hashfile oysbio-wallet-0.4.0.zip SHA256 # Windows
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
- Several wallets side by side, each with its own accounts, opened with one password. Create a new wallet, or bring
  one by its recovery phrase, a private key or a keystore file (the encrypted JSON file from geth, MyEtherWallet and
  others; scrypt or pbkdf2).
- Send a share of a balance (25%, 50%, 75%, Max), receive with a QR code, see incoming and outgoing activity.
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
- Permissions: `storage` and `alarms`. The wallet talks only to the four OysBio servers listed in
  [src/manifest.json](src/manifest.json) (Mainnet and Testnet RPC and explorers). No analytics, no remote code.
- To show balances and history it sends your public addresses to those servers. See the
  [privacy policy](https://oys.bio/wallet-privacy).

## Build from source

Node.js 22.13 or later.

```bash
npm ci
npm test            # unit tests (vault, accounts, keystore files, networks, manifest, swap)
npm run build       # the extension in dist/ (load it with "Load unpacked")
npm run release     # release/oysbio-wallet-<version>.zip and the Chrome Web Store package
```

| Path | Content |
| --- | --- |
| `src/` | The extension: `manifest.json`, `popup.*` (screens), `background.js` (service worker: keys, signing, RPC), `inpage.js` and `content.js` (the provider for web pages), `core/` (vault, accounts, keystore files, assets, networks, swap), icons and font |
| `test/` | Unit tests and keystore test files written by geth (a throwaway test account) |
| `download/` | Released packages with their SHA-256 |

## Reporting a vulnerability

Please do not open a public issue. See [SECURITY.md](SECURITY.md).

## License

MIT, see [LICENSE](LICENSE). The Host Grotesk font (`src/fonts/`) is under the SIL Open Font License 1.1
([OFL.txt](src/fonts/OFL.txt)). The OYS BIO CHAIN name and logo are trademarks of OysBio and are not covered by the MIT
licence.
