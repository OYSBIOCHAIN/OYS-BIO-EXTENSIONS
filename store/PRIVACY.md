# OysBio Wallet Privacy Policy

Version of 28 December 2026 (wallet 0.10.23). This is the same policy as https://oys.bio/wallet-privacy. The wallet is
published in the Chrome Web Store.

## In short

OysBio Wallet is a self-custody wallet. Your recovery phrase, private keys and password stay in your browser, encrypted,
and are never sent to us or to anyone else. To show balances and history and to send your transactions, the wallet sends
your public addresses and the transactions you sign to the servers of the network you use. We do not sell data, show
ads, or track your browsing. The wallet contains no analytics.

## Who is responsible

OysBio Wallet is published by the OysBio team ("we"), which also runs oys.bio, the OysBio explorer and the OysBio RPC
servers. Questions: GitHub issues at https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS. Security problems: the private
reporting described in SECURITY.md of that repository.

## What the wallet stores on your computer

| Data | Where | Why |
| --- | --- | --- |
| Recovery phrases and private keys | Extension storage, encrypted with AES-256-GCM under a key made from your password (PBKDF2, 1,000,000 rounds) | Signing what you approve |
| Unlocked keys during a session | Browser memory only; cleared when the wallet locks or the browser closes | You do not retype the password for each action |
| Settings: account names, network, lock time, currency, networks and RPC addresses you added | Extension storage | Your settings |
| Sites you connected, and the account each may see | Extension storage | Remembering your approvals; you can disconnect a site at any time |
| Tokens you added, transactions you sent, bridge transfers, permissions you gave | Extension storage | Showing your tokens, activity and the state of your transfers |
| Names you gave to addresses in Chat, and which chats you pinned, archived, muted, read or hid; notification settings and marks of what was already announced (private marks encrypted with your wallet's key) | Extension storage | Showing names and your chats as you left them; announcing each message or transfer once |
| The list of new messages and transfers | Browser memory only | The Notifications list and the badge |
| Email tab (optional): the newest 50 messages of each account whose Email tab was opened, as plain text, what was read, and how far the chain was read | Extension storage, sealed with the key of your password under a name that is not the address | Showing your mail; gone with Erase this wallet |
| Email tab: the public mail keys of other OysBio Mail mailboxes, as published on OysBio Chain (nothing of your wallet) | Extension storage | Checking who sent a message; gone with Erase this wallet |
| Email tab, Sync with OysBio Mail (optional, on by default): what email.oys.bio last said of the messages of the tab (read, starred, folder, deleted), and the changes you made in the wallet that are not sent yet | Extension storage, sealed with the key of your password under a name that is not the address | Showing the same mail as email.oys.bio, also when it cannot be reached; gone with Erase this wallet. Turning the sync off forgets what the server said and keeps only your own changes |

Your password is never stored. None of the data above is sent to us, except the read, star and delete changes of Sync
with OysBio Mail, which go to email.oys.bio as described below.

## What the wallet sends over the network

| Data | Sent to | Why |
| --- | --- | --- |
| Your public addresses and the transactions you sign | OysBio RPC servers (rpc.oys.bio, testnet-rpc.oys.bio) | Balances, fee estimates, sending transactions |
| Your public addresses | OysBio explorer (explorer.oys.bio, explorer-testnet.oys.bio) | Tokens, NFTs, history and token permissions |
| The address of the selected account, once a minute while notifications are on (the default; Settings, Notifications) | OysBio explorer | New chat messages and private transfers for that account |
| A request for market prices of a fixed list of coins (no address, no balance) | OysBio explorer, which reads the prices from CoinGecko for all users together | The value of your balances in your currency |
| Your public address and the transactions you sign, only while you use that network | The RPC of that network: built in are PublicNode, Base, Arbitrum, Optimism and dRPC; or the address you set | Balances and transactions on other networks |
| When you use Bridge: your address, the recipient and the amount | The routers asked for a quote: Relay (api.relay.link), Across (app.across.to), deBridge (dln.debridge.finance), and an intents service through the OysBio explorer | Quotes and the transfer you choose; each router works under its own privacy policy |
| Chat messages you write: public ones as plain text, private ones encrypted on your computer | OysBio Chain, in a transaction you confirm, or through the relay of the OysBio explorer | Delivering the message. Everything on a blockchain is public and permanent; a private message stays encrypted, but that it exists does not |
| Private transfers (optional): your public address, your private address and a signature when you open a private balance; then proofs that name no sender, receiver or amount | OysBio explorer | Running the private balance. A transfer carries a sealed record that an offline disclosure key can open, for a single transfer, when the law requires it. The service checks the country of your connection, because it is not offered in every country |
| Quantum vault (optional): your vault address | OysBio explorer and RPC | Reading the vault's state and sending what you sign |
| Wallet names (optional): the account address, the reservation and the signatures, only when you register, renew or release a name; nothing when you do not use names | OysBio explorer (explorer.oys.bio/api/names, explorer-testnet.oys.bio/api/names) | Sending your free name request to OysBio Chain for you. The name and its owner are public on the chain |
| Email tab (optional, while the wallet is unlocked): requests for the mail posted on OysBio Chain and for the transactions that carry it, the same for every user who reads that part of the chain; look-ups of the OysBio names of senders, mixed with a few names of other mailboxes | The RPC set for OysBio Chain (rpc.oys.bio unless you set another) | Finding mail for your account and checking that the OysBio Mail relay posted it. The mail is opened on your computer with keys made from a signature, which are never kept |
| Email tab, Sync with OysBio Mail (optional, on by default; Settings, Notifications): only for an account whose Email tab was opened, while the wallet is unlocked and the Email tab is open or the check for new email runs, at most about once a minute: the account's address, the time, a random number used once and a signature of a text bound to email.oys.bio; when you mark, star, delete or restore messages in the wallet, also the ids of those messages (the transaction and position of each on OysBio Chain) and the change | OysBio Mail (email.oys.bio), with no cookie | Showing which messages are read, starred, in Trash or deleted on email.oys.bio, and keeping the changes you make in the wallet there too. The answer holds only these marks, never a message. The signature is made inside the wallet, names email.oys.bio and the request, and is good for that one request |
| Pay (optional): the transactions you approve, to the address or contract shown in the review (for oysbio.com, its payment contract; for mail storage, the OysBio fee vault) | The RPC of the network in use | Sending the payment you approved |

The private transfer page downloads its proving keys from the OysBio explorer. They are data, not code, and each is
checked against a SHA-256 stored in the add-on. The wallet loads no code from the internet.

All requests use HTTPS (plain HTTP only to a node on your own computer). Like any web server, these servers see your IP
address and the time of a request. OysBio server logs are kept for operations and security for a limited time and are
not used to build profiles. Transactions you send become part of a public blockchain: anyone can see them, and they
cannot be deleted.

## What the wallet does not do

- It does not send your recovery phrase, private keys or password anywhere.
- It does not read or collect the pages you visit. It adds a wallet connector to web pages so that a site can ask to
  connect; a site receives your address only after you approve.
- It contains no analytics, advertising or tracking code.
- It does not contact the servers named by NFT contracts. Pictures stored on the blockchain are shown directly; other
  pictures come through the OysBio explorer, which sees the NFT contract and item number, not your address.
- It uses the camera only in the tab of Scan a QR code, after Chrome asks you. Camera frames and images you choose are read
  on your computer and are never stored or sent.
- It does not show the sender, the subject or the text of an email in a notification.
- We do not sell or transfer user data, and do not use it for advertising, credit decisions or anything other than the
  features described here.

## Your choices

- Disconnect a site: Settings, Connected sites.
- Turn off the check for new messages and transfers, or the computer alerts: Settings, Notifications.
- Stop matching read, starred and deleted email with email.oys.bio: Settings, Notifications, Sync with OysBio Mail.
- Choose the RPC server of a network, or remove a network you added: Settings, Networks.
- Remove a permission you gave to a contract: Settings, Token permissions.
- Delete everything the wallet stores: Settings, Erase this wallet, or remove the add-on.

## Security

You are responsible for keeping your recovery phrase and password safe. We cannot recover them and will never ask for
them. Anyone who has your recovery phrase controls your assets. The wallet has been audited internally; an external
audit will be commissioned once funding is available.

## Children

OysBio Wallet is not intended for children under 18.

## Changes

If this policy changes, the new version is published at https://oys.bio/wallet-privacy with its date.
