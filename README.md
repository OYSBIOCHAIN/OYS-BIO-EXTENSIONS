<p align="center">
  <a href="https://wallet.oys.bio"><img src=".github/assets/oysbio-wallet-github-banner.png" alt="OysBio Wallet: your keys stay in your browser. Every request explained in words." width="100%"></a>
</p>

<h3 align="center">$OYS - Powering a healthier world</h3>

<p align="center">
  <a href="https://chromewebstore.google.com/detail/oysbio-wallet/ehlhmoebnkcbjifpooeaalihnacjoodc"><img src=".github/assets/pill-addchrome.png" alt="Add to Chrome" height="40"></a>&nbsp;
  <a href="https://wallet.oys.bio"><img src=".github/assets/pill-site.png" alt="wallet.oys.bio" height="40"></a>&nbsp;
  <a href="https://oys.bio/wallet-privacy"><img src=".github/assets/pill-privacy.png" alt="Privacy policy" height="40"></a>&nbsp;
  <a href="SECURITY.md"><img src=".github/assets/pill-security.png" alt="Security" height="40"></a>
</p>

<p align="center">
  <a href="https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS/actions/workflows/ci.yml"><img src="https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://chromewebstore.google.com/detail/oysbio-wallet/ehlhmoebnkcbjifpooeaalihnacjoodc"><img src="https://img.shields.io/chrome-web-store/v/ehlhmoebnkcbjifpooeaalihnacjoodc?label=Chrome%20Web%20Store&color=0c5f5a" alt="Chrome Web Store version"></a>
  <img src="https://img.shields.io/badge/Manifest-V3-072e2b" alt="Manifest V3">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0c5f5a" alt="License: MIT"></a>
</p>

<br>

**OysBio Wallet** is the browser wallet for **OYS BIO CHAIN**. Hold OYS, tokens and NFTs in one or several wallets,
sign in to OysBio apps, and keep coins and tokens on Ethereum, Base, Arbitrum, Optimism, BNB Chain, Robinhood Chain
and any EVM network you add. Before you approve anything, the wallet tells you in plain words what it does.
A Manifest V3 extension for Chrome.

> [!WARNING]
> **Early release.** It has been audited internally; an external audit will be commissioned once funding is available.
> Use it on the Testnet and with small amounts for now.

<p align="center">
  <img src=".github/assets/oysbio-wallet-screens.png" alt="OysBio Wallet screens: the tokens, a payment before it is sent, an approval explained in words and the accounts" width="100%">
</p>

## Install

1. Open [OysBio Wallet in the Chrome Web Store](https://chromewebstore.google.com/detail/oysbio-wallet/ehlhmoebnkcbjifpooeaalihnacjoodc)
   (offered by OYSBIO WALLET, item `ehlhmoebnkcbjifpooeaalihnacjoodc`) and click **Add to Chrome**. Chrome keeps it
   up to date.
2. Pin the wallet from the puzzle-piece menu and click its icon.
3. Create a wallet (set a password, write the 12 words on paper), or choose **I already have a wallet** and use a
   recovery phrase, a private key or a keystore file (JSON).

> [!CAUTION]
> The wallet is offered only through the Chrome Web Store. Treat any ZIP download of OysBio Wallet as fake.

<details>
<summary><b>Installed it from a ZIP before?</b></summary>

<br>

A wallet loaded with "Load unpacked" never updates itself, and it is a separate extension from the store version,
which starts empty. Write down your 12 words, install the store version, choose **I already have a wallet**, enter
your 12 words, then remove the ZIP version on `chrome://extensions`.

</details>

## What it does

**Hold and send**
- Coins, tokens and NFTs (ERC-20, ERC-721, ERC-1155) on OysBio Chain Mainnet and Testnet, found for you.
- Several wallets side by side, each with its own accounts, opened with one password. Bring a wallet by its recovery
  phrase, a private key or a keystore file (the encrypted JSON file from geth, MyEtherWallet and others; scrypt or
  pbkdf2).
- Copy the address of any account in the list without switching to it. Each account has its own mark.
- Send a share of a balance (25%, 50%, 75%, Max) and check it on a page of its own before it goes: the whole address,
  the fee, the total, and whether this wallet has paid the address before. Receive with a QR code, and see incoming and
  outgoing activity. A transaction you send reads Pending until its network confirms it.
- **Pay** on the home screen: scan a QR code (in a tab of the wallet, read on your computer) or paste a payment
  link, take a wallet name, pay for mail storage or an oysbio.com plan. Every payment opens the same review as Send.
  Receive can put an exact amount, of OYS or of a token, in its QR code.

**Know what you sign**
- Connects to web pages (EIP-1193 and EIP-6963). Every request is explained in words before you approve it: token
  transfers, approvals, unlimited allowances and "all NFTs" permissions. Blind signing (`eth_sign`) is refused.
- Lists the permissions you gave to contracts and revokes them.

**Wallet names and hybrid signatures (OysBio Chain Mainnet and Testnet)**
- An account can take a name such as `yourname`, 5 to 10 letters (a-z) or digits. A name is optional. The first one is free and
  needs no coins; each further name costs 1,000 OYS once (Testnet: tOYS) and never expires. Send and Chat accept a name and
  always show the address that the wallet read from the contract next to it.
- An account can be protected by two keys: every transaction then carries an ECDSA and an ML-DSA-44 signature (type `0x50`). The
  recovery phrase holds both keys. This is optional; gas is higher, and off-chain approvals such as token permits stop working
  for that account.
- The home shows one total of the account and its quantum vault (see below); a tap shows both parts.

**Private transactions (an optional trial on OysBio Chain without a fixed end, and the testnet)**
- **Private** opens in the wallet's own window, or in the browser's side panel: open a private balance, add coins, send
  to one wallet or to a list, take coins out, and read the history. The zero-knowledge proofs are made on your computer, inside the extension, so no website is
  involved. Taking coins out costs 5% of the amount; a private transfer costs 0.01 OYS, whatever the amount.
- Private from the public, the explorer and the validators. Not anonymous: an offline disclosure key can open a single
  transfer when the law requires it. Adding and taking out are ordinary, public transactions. Audited internally; an
  external audit will be commissioned once funding is available. Not offered in every country.
- The [OysBio App](https://app.oys.bio/shielded) does the same with the wallet as signer. The text that opens the private
  balance can spend it, so it is signed for app.oys.bio only, word for word. Every other site is refused.
- The page is the one of the App, and the programs that make the proofs are the published ones, byte for byte
  ([src/private/circuits.json](src/private/circuits.json) lists their SHA-256). The proving keys are loaded from the
  OysBio explorer and checked against their SHA-256 before they are used.

**OysBio Chat (OysBio Chain Mainnet and Testnet)**
- **Chat** is a tab of the home (Tokens, NFTs, Chat, Activity; on Mainnet also Email): the newest messages, one row
  per writer, and a count of the new ones. A row, or Open Chat, opens the chat in the wallet's own window: write to any
  address on OysBio Chain. A public message is plain text that anyone can read on the chain. A private message is
  locked on your computer for the receiver and for you: only those two wallets can open it. Before it is locked, the
  receiver's key is checked against the chat contract through the wallet's own node. Every message stays on the chain.
- The chat window works like a phone chat app: search, pinned and archived chats, mute, unread counts, reply, copy and
  message info, and each message shows only its true state (sending, on chain, failed). These choices stay in this
  browser only and are never sent anywhere.
- Your chat key is published once, with one transaction. It is made from one signature of a fixed text, which the
  wallet signs for its own Chat page, app.oys.bio and the OysBio explorers only, word for word. The chat page may call
  two functions of the chat contract (publish the account's own key, send a message) and pay the private vault, and
  nothing else; each transaction is shown first, with its fee, and sent from the account it shows.
- A private message without coins goes through the OysBio relay, so it costs you nothing and the chain names neither
  side. In a browser, the relay takes messages only from this wallet and the OysBio sites.

**OysBio Mail (OysBio Chain Mainnet)**
- **Email** is a tab of the home on Mainnet, next to Chat: the newest messages of the account's name@oys.bio
  mailbox. While the wallet is unlocked it reads the mail from the chain through the RPC set for OysBio Chain and
  opens it on your computer with keys made from one signature, which are never kept. A message is shown as plain
  text only. Writing, replying and attachments open email.oys.bio. New mail is counted in the notifications without
  the sender, the subject or the text.
- Mark as read, star and delete match email.oys.bio (Settings, Notifications, Sync with OysBio Mail; on by default). Delete
  moves a message to Trash; the wallet never deletes one for good.

**Notifications**
- Every minute the wallet looks for what came in for the selected account on OysBio Chain: public and private
  messages, and (every two minutes) private transfers. The Chat tab counts new messages; Private counts private
  transfers and the home shows a short line for them (on networks without a Chat tab the line counts new messages
  too); the wallet's icon shows a number. A message opens its conversation in the wallet.
- Messages that the relay carried and private transfers are found only while the wallet is unlocked, with the
  account's own keys. While it is locked the wallet still sees what the chain addresses to the account by name: public
  messages, private messages sent from a wallet (counted, never opened) and coins that wait in the private vault. The
  list lives in the browser's memory and is gone when the browser closes. On disk the wallet keeps, for each account,
  the newest block it saw, the amount waiting, and the time and the private service's public state of its last look
  for private transfers, under a SHA-256 name of the network and the address (not the address
  itself, though anyone who tries the addresses of the chain can match it); the newest private transfer seen is
  encrypted with the wallet's key. It holds no text.
- The check asks the OysBio explorer for the selected account once a minute, also while the wallet is locked. Alerts
  of the computer are optional: the browser asks for them when you turn them on; they never show the text of a message,
  and for private messages and transfers neither the writer nor the amount. Turn the whole watch off under Settings,
  Notifications.

**Quantum vault (Testnet, and a trial on Mainnet)**
- A vault whose only key is a hash-based one-time signature (Winternitz over keccak256), made from your recovery
  phrase: the same words give the same vault on any computer. Each transfer is signed by a new key, and a key never
  signs two different transfers, also across browsers: before a key's first signature the wallet looks for one
  already made public. On OysBio Mainnet it is an optional trial: the vault contract has been audited internally, and an
  external audit will be commissioned once funding is available, so use it only with small amounts.

**Swap and bridge**
- Swap OYS and tokens through OysBio DeFi, and wrap or unwrap OYS (WOYS). The wallet uses only the router, factory
  and WOYS addresses built into it, approves a token for exactly the amount of the swap, and does not send a swap
  that would move the price by more than 15%.
- Bridge between chains inside the wallet, on the second half of the Swap screen (Swap | Bridge): the routes of
  several routers compared by what arrives, the cost and the time, or, with the Private route switch, privately
  through a confidential swap. The wallet checks the router's
  transaction against the contracts built into it before it signs. Each route includes an OysBio fee of 2% of the
  amount (shown on the Bridge screen and in the review), on top of the router's own fee and the network fee.

## Networks

| Network | Chain ID | Coin |
| :-- | :-- | :-- |
| OysBio Chain | `69797` | OYS |
| OysBio Chain Testnet | `69798` | tOYS (no value) |
| Ethereum | `1` | ETH |
| Base | `8453` | ETH |
| Arbitrum One | `42161` | ETH |
| OP Mainnet | `10` | ETH |
| BNB Smart Chain | `56` | BNB |
| Robinhood Chain | `4663` | ETH |
| Any EVM network you add | yours | yours |

Change the RPC of any network; the wallet checks the chain ID with the RPC before it saves. On the other networks it
holds and sends the coin and the tokens you add; the token list found for you, NFTs, explorer history, the
permissions scan and Swap are on OysBio Chain.

## Security model

| | |
| :-- | :-- |
| **Keys at rest** | Recovery phrases, private keys and the password stay in the browser, encrypted with AES-256-GCM under a key derived from your password with PBKDF2-SHA-256 (1,000,000 rounds) |
| **Unlocked wallet** | Lives only in session storage; locks itself after 1 minute to 4 hours, as you choose, and when the browser closes |
| **Keystore files** | Decrypted inside the wallet with their own password; neither the file nor that password is kept. Work factors are limited so a crafted file cannot freeze the wallet |
| **Permissions** | `storage`, `alarms` and `sidePanel`; `notifications` only when you turn on alerts of the computer (Chrome asks you then). Host permissions for the five OysBio servers in [src/manifest.json](src/manifest.json). Other networks are reached over HTTPS through their own RPC; plain HTTP only to localhost and 127.0.0.1. No analytics, no remote code |
| **What leaves the browser** | Your public addresses, to the OysBio servers for balances and history (for private transfers also the proofs and the signed orders, which name nobody; for Chat the messages to and from your address, and private messages already locked, to the relay; for Email the read, star and delete marks, to email.oys.bio), and on another network to that network's RPC (built in: PublicNode, Base, Arbitrum, Optimism, dRPC; or the one you set). See the [privacy policy](https://oys.bio/wallet-privacy) |

Found a vulnerability? Please do not open a public issue: see [SECURITY.md](SECURITY.md).

## Build from source

Node.js 22.13 or later.

```bash
npm ci
npm test              # unit tests: vault, accounts, keystore files, networks and custom RPCs, manifest, swap, bridge, private transactions
npm run build         # the extension in dist/ (load it with "Load unpacked" to develop)
npm run build:store   # the store build
node pack.mjs store   # release/: the Chrome Web Store package
```

| Path | Content |
| :-- | :-- |
| [`src/`](src) | The extension: `manifest.json`, `popup.*` (screens), `background.js` (service worker: keys, signing, RPC), `inpage.js` and `content.js` (the provider for web pages), `core/` (vault, accounts, keystore files, assets, networks, swap, bridge, private transactions, quantum vault), `private/` (the page for private transfers and the programs for its proofs), icons and font |
| [`test/`](test) | Unit tests; keystore files and keys are generated when the tests run (`make-keystore.mjs`); `private-tx-vectors.json` holds throwaway keys made for the test vectors only |
| [`.github/`](.github) | CI, and the store releases: a pushed tag `v<version>` runs the tests, builds the package and submits it for review to the Chrome Web Store |
| [`tools/`](tools), [`store/`](store) | The store package, the store texts and pictures, and `tools/vault-lookup.mjs`, a read-only check of a quantum vault against any RPC (see [`docs/quantum-vault.md`](docs/quantum-vault.md)) |
| [`release-notes/`](release-notes) | The text of the GitHub release of each version; a change here on `main` makes the missing releases and updates the others |

Changes per version are in [CHANGELOG.md](CHANGELOG.md).

## License

MIT, see [LICENSE](LICENSE). The Host Grotesk font (`src/fonts/`) is under the SIL Open Font License 1.1
([OFL.txt](src/fonts/OFL.txt)). The OYS BIO CHAIN name and logo are trademarks of OysBio and are not covered by the
MIT licence.

<br>

<p align="center">
  <a href="https://oys.bio">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/assets/oys-bio-chain-symbol-on-dark-256.png">
      <img src=".github/assets/oys-bio-chain-symbol-on-light-256.png" alt="OYS BIO CHAIN" width="64">
    </picture>
  </a>
  <br>
  <sub><a href="https://wallet.oys.bio">wallet.oys.bio</a> · <a href="https://oys.bio">oys.bio</a> · <a href="https://explorer.oys.bio">explorer.oys.bio</a></sub>
</p>
