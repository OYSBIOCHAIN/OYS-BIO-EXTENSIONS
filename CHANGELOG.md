# Changelog

## 0.4.0 — 2026-11-29

- Swap: exchange OYS and tokens through OysBio DeFi on the Mainnet and the Testnet, and wrap or unwrap OYS (WOYS).
  The quote comes from the router contract on chain, and the screen shows the minimum you receive, the price impact
  and the fee before you confirm.
- The router, factory and WOYS addresses of both networks are built into the wallet. If the explorer names other
  contracts, the wallet refuses and sends nothing.
- A token is approved for exactly the amount of the swap, never without a limit. A swap that would move the price
  by more than 15% is not sent. A token that OysBio has not checked is marked "not listed", with a warning to check
  its address first.
- Bridge stays marked "Soon": no bridge is open.

## 0.3.4 — 2026-11-28

- Several wallets: create another wallet (a new recovery phrase) or import one; each wallet has its own accounts, and
  one password opens all of them. Settings show every recovery phrase.
- Start with a wallet you already have: a recovery phrase, a private key or a keystore file.
- Import a private key from an Ethereum keystore file (JSON, version 3: scrypt or pbkdf2), with the file's own
  password. The file and its password are not stored.
- The full OYS BIO CHAIN logo in the header and on the welcome and unlock screens; accounts grouped by wallet; the
  buttons at the bottom of a screen stay in view on long screens.

## 0.3.3 — 2026-11-28

- OYS BIO CHAIN logo, icons and coin picture.
- Send screen: 25%, 50%, 75% and Max fill the amount from the balance; for OYS, Max keeps a reserve for the network fee.
- ERC-1155 items: Max fills the number held.

## 0.3.2 — 2026-11-27

- Token pictures from the explorer.

## 0.3.1 — 2026-11-25

- QR code on Receive, ERC-1155 sends, NFT pictures stored outside the chain fetched through the explorer, a full list
  of token permissions to revoke.
