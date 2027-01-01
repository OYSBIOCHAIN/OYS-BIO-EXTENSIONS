# Changelog

## 0.10.27 — 2027-01-02

- Stricter check of transaction data and of typed data in requests of sites: bytes that are not whole are refused before anything is shown. Tests: test/requests.test.mjs.
- When the network does not answer a send, the wallet asks for the transaction by its hash. If the network has it, it is sent like any other. If nobody can tell, it stands in Activity as pending, and a screen says that it may have been sent and should not be sent again before a look there; a site gets the hash. A refusal of the network is an error, as before. One path for every transaction, also with hybrid signatures, from the vault, in a swap, on the bridge, and in Chat and Private. Tests: test/requests.test.mjs, test/pq-account.test.mjs, test/fv3-audit.test.mjs.
- Email: long messages are turned into text faster, and texts in requests of sites are read faster. Tests: test/mail-inbox.test.mjs, test/private-tx.test.mjs.
- Email: a message says whom it was written to, and when your mailbox is not among the receivers. Tests: test/mail-inbox.test.mjs.
- Email: the list of public mail keys takes no record with a date in the future and always keeps the keys of the senders of your messages. The holder of a sender's name is read again after an hour, not after a day. Tests: test/mail-inbox.test.mjs.
- Chat: the list, a quote, a reply and copied text say when the sender of a message is not proved, as the open chat does.
- Locking the wallet also ends work that was waiting for the network: no key is made after the lock. Tests: test/pq-account.test.mjs.
- Activity on OysBio Chain also shows what this account sent and no block holds yet, above the list of the explorer.
- The dependency ws, which is not part of the built extension, is 8.23.4.
- The window of a request takes the width it gets. Its frame makes it narrower than the popup, so on Windows the right edge was cut.
- A request that came at the moment in which the window closed itself was written down but stayed without a window. Closing and asking now run one after the other. The look whether an address uses hybrid signatures waits 2 seconds at most before the window opens (it is made again, in full, before anything is signed), and a minimised window is brought back. Tests: test/approval-window.test.mjs (new).
- src/core/pins.js is again the app's registry byte for byte (entries of app pages that the wallet's own screens do not use).
- No new permission and no new host.

## 0.10.26 — 2026-12-29

- Two windows: a payment, a swap, a Revoke, a connection and a signature are bound to the account that the window showed. When another account was chosen in a second window, nothing is signed, the request stays, and the approval window is drawn again. Tests: test/fv3-window.test.mjs, test/fv3-audit.test.mjs (new).
- Swap: the review names the highest network fee and is made only when the price of gas can be read; that price bounds what is signed. Revoke: the first press shows the fee on the button, the second one sends, never above that fee. Tests: test/fv3-audit.test.mjs.
- Bridge, Across routes: the wallet follows what the delivery contract holds after each instruction, and accepts a route only when the delivered asset, and the coin after an unwrap, go to the recipient at the end. Answers of routers are limited in size. Tests: test/hostile-data.test.mjs (new).
- Typed data (eth_signTypedData_v4): the data must fit its own types exactly. A field named twice, a field the message does not hold, and data nested or repeated beyond any known use are refused with a sentence for the site. The size of a message counts its bytes, and an amount or a gas limit is at most 32 bytes long. Tests: test/hostile-data.test.mjs.
- Names and symbols of tokens and collections: characters that hide or turn text are written out, for example [U+202E], as in messages and typed data.
- Hybrid signatures: the list of service addresses for which the wallet does not turn them on follows the registry of the chain; a test compares the two in the full project. Tests: test/fv3-audit.test.mjs, test/pq-account.test.mjs.
- Vault: accounts, keys, recovery phrases and names that two windows add or change at the same moment are written one after the other, so all of them are kept. Tests: test/vault-queue.test.mjs (new).
- Chat and Private pages: the current files of app.oys.bio, byte for byte (private-app.sha256 pins the new copies). A message, a payment or a chat key goes only with the account it was made for. A message that was sent but whose confirmation was not seen reads "Not confirmed yet", without Retry.
- Private page: the wallet compares the proving key that the private service names with the keys built into the wallet, and stops with a clear sentence when it does not know it.
- The icon in the browser's toolbar (16 and 32 pixels) is drawn with a heavier line, so its two rings stay clear at that size.
- src/core/pins.js is again the app's registry byte for byte (entries of app pages that the wallet's own screens do not use).
- No new permission and no new host.

## 0.10.25 — 2026-12-28

- New ground behind the welcome, unlock and home screens: a small isometric station on the network's floor instead of the film. It is one inline drawing (tools/make-stage.mjs) with lights that move by CSS only. On home a lime light leaves the station after this account sent coins and comes in after it received the coin of an OysBio network, once per transaction and only for the last 10 minutes; private transfers give no sign. With reduced motion set on the computer nothing moves. src/media is gone and the store package is about a quarter smaller. Softer colour transitions on all screens. Tests: test/stage.test.mjs (new).
- Private transfers: the notification "Private transfer received" comes only after the step stands in the public anchor contract in a final block, read from the RPC set in the wallet. Before, two signatures of the validators were enough. When the chain cannot be read, nothing is announced and the next look asks again. The note about a transfer that waits to be claimed now says that this is what the private service says.
- Private page: a transfer is shown as done only when the state in the anchor contract shows it. Otherwise it reads as not confirmed, and asking again sends the same order, so its coins can be spent only once. The files come from the app byte for byte; private-app.sha256 pins the new copies.
- Bridge: the service address and the asset ids of the private route are kept as their SHA-256, and only routers the wallet knows by name are offered. The values that are accepted are the same as before; saved transfers keep working. Tests: test/bridge.test.mjs.
- src/core/pins.js is again the app's registry byte for byte (the new NFT market contracts, and the earlier ones for cancel and withdraw only). The wallet's own screens do not use these entries.
- No new permission and no new host.

## 0.10.24 — not released in the store (included in 0.10.25)

- Wallet names: the example in the Pay screens, in the name field and in the messages is now "yourname". No other change; no new permission and no new host.

## 0.10.23 — 2026-12-26

- Chat in the wallet's own window has the design of app.oys.bio/chat: a chat list and a conversation (one at a time in a narrow window, with a back arrow), search (it also finds archived chats), filter chips, pin (up to 5 chats), an archive folder, mute, unread counts, mark as read or unread, Hide from this device, menus for a row, a message and the header, reply, copy, message info, select many, a jump-to-bottom button with a count, day separators, and only true message states (sending; on chain, with a link to the transaction; failed, with Retry, Edit and Remove); contact and group info panels. Pinned, archived, muted, read and hidden chats and messages are kept in this browser only, separately for each wallet, never written to the chain and never sent anywhere; the messages themselves stay on the chain. The files come from the app byte for byte: pages/Chat.vue, components/Icon.vue, lib/chat-view.js (new, added to sync-private.mjs) and lib/pq-core.js; private-app.sha256 pins the new copies.
- The popup now builds every screen through one shared function that escapes all values (src/core/safe-html.js, new): every value is escaped unless it is markup built by that function, and the popup writes HTML into the page only through it. A link taken from data opens only an http or https address (anything else, such as a javascript: link set as the explorer of a custom network, gives a link that goes nowhere); a picture is only a data:image or a file of the extension. No visible change otherwise. Tests: test/safe-html.test.mjs (new).
- Sign requests: no site, email.oys.bio included, can get the text that the wallet signs by itself for Sync with OysBio Mail ("OysBio Mail state") signed, also when it is written with other spacing, case or look-alike letters, or placed after a first line. The site gets error 4100 and no prompt opens. The wallet's own signing for the sync is unchanged. Tests: test/pq-mail-keytext.test.mjs.
- Email tab, mail from outside OysBio: a sender name that looks like an address or names OysBio, and is not the real address, is no longer shown as the name. The row shows the real address first, then "Says" and the name, with the mark "Name not confirmed". A message from outside whose From address ends in @oys.bio, without a passed DMARC check, gets the mark "Claims an @oys.bio address". Wallet mail, outside mail with a plain name and genuine @oys.bio mail are unchanged. Tests: test/mail-inbox.test.mjs.
- Swap: the wallet sends the router functions that check what really arrives (swapExactETHForTokensSupportingFeeOnTransferTokens, swapExactTokensForETHSupportingFeeOnTransferTokens, swapExactTokensForTokensSupportingFeeOnTransferTokens), so a token that takes a fee when it moves can no longer pay out less than "Minimum received": the swap fails instead. Tests: test/dex.test.mjs, test/combined.test.mjs.
- Private payments on the Testnet: the fee shown includes the pool's 5% deposit fee next to the relay fee (0% there), so the total shown is 5%. Before, only the relay fee was read and 0% was shown.
- src/core/pins.js is again the app's bridge registry byte for byte (the Sepolia test coin is pinned as a native coin, and the pinned kind is always used). The wallet's own bridge does not use these entries; no change in behaviour.
- No new permission and no new host.

## 0.10.22 — 2026-12-25

- Email tab, matching OysBio Mail: with the new switch Settings, Notifications, Sync with OysBio Mail (on by default), the wallet asks email.oys.bio which messages of the tab are read, starred, in Trash or deleted. Each request is signed inside the wallet for that one request: the signed text names email.oys.bio, the address, the time, a random number used once and the action; no cookie is sent. It asks only for accounts whose Email tab was opened, while the Email tab is open or the check for new email runs, at most about once a minute, and only when the tab holds mail. Email in Trash, archived, marked as spam or deleted on the web leaves the list, the counts, the badge and the notifications.
- Each row has a ⋮ menu (Mark as read or unread, Star, Delete, Select); Select and Select all pick many messages for Mark as read or unread, Star and Delete; an opened message has the same tools. Delete moves the message to Trash on email.oys.bio, hides it at once and offers Undo for six seconds; the Trash view lists it with Move to Inbox. The wallet never deletes forever.
- Changes show at once, are sealed with the other mail data and are sent two seconds later in groups of up to 500. When email.oys.bio cannot be reached, is busy or has no mailbox for the account, the Email tab keeps the mail from the chain with the last known marks and tries again later (one minute, doubling to 30 minutes), silently. A change the server refuses as a whole is kept in the wallet only.
- Email tab, relay check: a message counts only when the OysBio Mail relay posted it to the chat contract. The wallet used to ask the RPC about the transactions of the messages it could open (by hash, then a receipt to open a message again, then the sender's name), which told the RPC operator which mail was the account's. It now asks, for every window of the chain it reads, about every transaction that holds a message, whoever it is for, so the questions are the same for every reader of that window. The calls go in JSON-RPC batches; a block with 10 or more such transactions is asked whole with eth_getBlockReceipts; answers are remembered while the background runs. A look spends at most 100 RPC credits on this check, newest block first; what does not fit waits for the next look and is never let through unchecked. A message still marked "Checking the sender" opens again from the events of the whole window that holds it, never from its own transaction. Sender names are asked from OysBio Names in one batch with up to three names of other mailboxes mixed in.
- A second, separately written test for hybrid accounts and OysBio Mail (test/pq-mail-keytext.test.mjs): email.oys.bio gets only its two fixed texts signed for an enrolled address (the mail key text, and the mailbox statement when it names this wallet's own mail key); any other text, and these texts from another site or for another address, stay refused. No change in behaviour.
- The manifest gains one host, https://email.oys.bio/*, for the sync requests. It adds no new warning, as the wallet connector already runs on all sites. No new permission.

## 0.10.21 — 2026-12-25

- Home: a Pay button next to Receive. On OysBio networks the buttons are Send, Receive, Pay, Swap and Private; on other networks Send, Receive, Pay and Swap; All networks keeps Send, Receive and Swap.
- Pay opens one list: Scan a QR code, Wallet name (OysBio networks), Mail storage and oysbio.com, with a field to paste a payment link. Every payment ends in the same review and the same send as Send (fee, nonce, hybrid-account signature, network check).
- Scan a QR code opens in a tab of the extension (popup.html?view=payScan) and asks for the camera through getUserMedia, so the manifest is unchanged. Frames are read on the computer by BarcodeDetector where the browser has it and by the bundled decoder qr 0.7.2 (MIT OR Apache-2.0, built as its own file dist/qr-decode.js and loaded only by this screen). Choose an image reads a picture of a code; Paste a payment link reads the text.
- A code may only be a 0x address (a mixed-case address must carry a valid checksum), an OysBio name of 5 to 10 letters or digits, an EIP-681 coin payment, an EIP-681 token transfer, or an oysbio.com payment at the contract pinned in the wallet. Anything else is refused with a plain sentence. An amount of 0 is refused, a coin amount may be at most 1,000,000,000 and a token amount at most 10^36 smallest units, and a code never makes any other contract call. A code for another OysBio network switches only after Switch and continue.
- oysbio.com: Standard (25 OYS a month), Premium (50 OYS a month) or a top-up of any amount, sent with pay(ref, product) to the oysbio.com payment contract (Mainnet 0x33127A76F6F5f213E0366599fFF35E394e618af7, Testnet 0xb18e35B6748aDcE7c29843793c1c05AFB0615F01), where ref is keccak256 of "oysbio.com|" and the top-up code. A link of that form that names any other contract is refused with a warning and nothing is sent. A code that was scanned or pasted (not typed in the wallet) adds a review note that the reference decides which oysbio.com balance is filled and that the wallet cannot tell whose it is. The background checks the contract, the product, the plan price and the amount again before it signs.
- Mail storage: 500 MB of attachment storage for 365 days for 1,000 OYS, a plain transfer on OysBio Chain Mainnet to the OysBio fee vault (0x842f1b0b10b44e374d8a80dd9fac17542908794c), from the account used on email.oys.bio. The receipt screen follows the transaction and lists the steps on email.oys.bio; the storage counts after 3 confirmations.
- Receive: Amount puts an EIP-681 request in the QR code (the address, the network and the amount, for a token the transfer). The amount is checked against the decimals of the coin or token, must be above 0 and at most 1,000,000,000. Remove amount brings back the plain address; Copy link copies the request.
- QR codes carry the OysBio Chain mark in the centre, drawn as one inline SVG at error correction level H; the mark's window is at most 22% of the width. A code that would need more than version 12 falls back to level M without the mark.
- Email tab on OysBio Chain Mainnet, next to Chat: the five newest messages, All email for the newest 50, and Write, which opens email.oys.bio. While the wallet is unlocked it reads mail from the chain through the RPC set for OysBio Chain and opens it with mail keys made from a signature of the same text as email.oys.bio; the keys are never kept. The first look reads back about 30 days. Only accounts whose Email tab was opened are read.
- A message is shown as plain text only: mail HTML becomes text, links are not clickable and no remote picture loads. Mail from outside OysBio carries an Outside mark with its sender checks. The sender's @oys.bio name is shown only for a message whose signature was verified against the sender's published key; a pending or unverified message shows the short address, "Says name@oys.bio" and the Sender not verified mark. Attachments are listed by name and size with Open in OysBio Mail; replies open in OysBio Mail. A message counts only when the OysBio Mail relay posted it and its signature fits the sender's published key or the OysBio Mail gateway.
- The newest 50 messages and the read marks are sealed with the key of the wallet's password, under a name that is not the address; a new password seals them again and a reset erases them.
- Notifications: new mail adds a New email entry, the count on the icon and, when desktop alerts are on, a desktop alert. They never show the sender, the subject or the text, only the mailbox ("For name@oys.bio"). Settings, Notifications has a New email switch.
- Sites: only https://email.oys.bio may ask the wallet to sign the texts of OysBio Mail, word for word and only for the account they name, and a mailbox statement only for the wallet's own mail key. An account enrolled for hybrid signatures may sign these two texts too (the mail key text and the mailbox statement, one per request, for the account itself); every other site text stays refused for it.
- A copy button styled as a full button shows its own words after a tap (for example Link copied).
- Includes everything listed under 0.10.20 (never released): Pending until the network confirms a transaction, old exchange rates named under the total, and Erase this wallet waiting for a receipt check that is still saving.
- No new permission.

## 0.10.20 — not released (included in 0.10.21)

- A transaction the wallet sends reads Pending until its network has put it in a block. The wallet reads the receipt through the RPC of that transaction's own network (no new host): the entry then reads Confirmed, or Failed (only the network fee was paid). Without a receipt after an hour it reads Not confirmed, never Failed. The note after Send, hybrid-account enrolment and key rotation use the same words. Entries written by older versions read as sent, as before, and a failed send is not counted as an earlier payment to that address.
- When the chosen currency is not US dollars and its exchange rates are more than an hour old, the note under the total says that exchange rates may be out of date. Dollar values are not affected.
- Erase this wallet waits for a receipt check that is still saving its result, so the activity of the erased wallet cannot come back afterwards.
- No new permission.

## 0.10.19 — 2026-12-25

- The line under the home buttons counts new messages again on networks without a Chat tab (other networks and All networks), where the wallet's icon still counts them; on OysBio networks it stays for private transfers.
- Erase this wallet now also clears the seeds and ML-DSA-44 keys made from the erased recovery phrases, as locking does, with the hybrid-account answers and vault addresses that belonged to them.
- The Safe approval of a hybrid account shows the network of the request, and says so when the wallet has moved to another network since; Approve then stays disabled, as for a transaction.
- OysBio Names: https://email.oys.bio may ask for the Commit and Register signatures of a free name, as app.oys.bio and the explorers do (one exact https origin, the built-in contract only, at most one day ahead, every request shown in the approval window).
- No new permission.

## 0.10.18 — 2026-12-24

- Home: four buttons on OysBio networks (Send, Receive, Swap, Private) and three on other networks and in All networks (Send, Receive, Swap).
- Swap and Bridge are one screen with a switch at the top (Swap | Bridge). The private route of the bridge is a switch at the bottom of the bridge form.
- Chat is a tab of the home list on OysBio networks: Tokens, NFTs, Chat, Activity. It shows the messages that came in, one row per writer, newest first, and a lime count of new ones on the tab. A row opens Chat at that conversation; Open Chat opens the chat page. A private message shows no text in the list.
- The line under the home buttons is for incoming private transfers; new messages are counted on the Chat tab.
- Wallet names: the name field shows a valid example.
- Chat and notification rows show "0x" in addresses correctly.
- No new permission.

## 0.10.17 — 2026-12-24

- Chat: before the wallet locks a message for someone, it checks all three parts of their published chat key: the X25519 part (it must give a shared secret), the ML-KEM-768 part (every 12-bit number of the key below 3329, the check of FIPS 203) and the Ed25519 part (not a small-order point). A key that fails is treated like no key: the chat shows "No chat key yet", a private message waits, locked for the sender alone, until the address publishes a usable key, and a group key is not sent to that member.
- Chat: a signature from a small-order Ed25519 key is never shown as signed.
- The same check as the Chat page of the OysBio explorers.
- No new permission.

## 0.10.16 — 2026-12-24

- Quantum vault: a vault transfer works when the explorer cannot be reached. The wallet then checks the vault's key through the network itself, shows the progress in Review and signs only after the whole check is done.
- Private page: before it takes a state of the private service, the page compares it with the anchor contract on the chain (Mainnet 0x5be375ec24c660085100de723fda465ece66bbdc, Testnet 0x0635133c12fbfe215da53fdc37afa4e1c8616aee), read from the public node of the network (rpc.oys.bio, testnet-rpc.oys.bio) at a final block. A state that differs from the one on the chain, or is older, is refused and nothing is sent; while a new state is still on its way to the chain, the page waits a few seconds.
- Private page: the same text as app.oys.bio: audited internally; an external audit will be commissioned once funding is available.
- Chat: an OysBio name (for example yourname) can be typed as the recipient of a chat, a public message or a group member. The wallet reads the name's address on chain through its own node and shows it beside the name; a name that is not registered or has expired is refused.
- Chat: when a name looks like another name, or changed hands a short time ago, the chat shows the same warning as the Send screen at the top of the conversation, and a message, payment or group invitation to that name goes out only on a second press. The warning comes from the explorer; the address is still read from the wallet's own node.
- Bridge: Across answers are checked on the whole 32-byte address word, not only its last 20 bytes; an answer that does not match is refused and nothing is sent.
- No new permission.

## 0.10.15 — 2026-12-24

- Wallet names on Mainnet and Testnet with OysBio Names 1.6.0 (Mainnet 0xa459cb73a9b8d8d8201b989647585eea740c9245, Testnet 0x6983f4c0054bb241ff9fa9460a9633c3bbad5bfd): the first name is free and gasless, a further name costs 1,000 OYS once (Testnet 1,000 tOYS) and never expires.
- A free name renews free only for the account that registered it; a received free name is kept by paying the fee once to make it permanent (makePermanent), or it runs out at its expiry.
- Mainnet names taken before are on the 1.6.0 registry with the same holder, expiry and primary name.
- Includes everything listed under 0.10.13 (never released): Send to a name, signed reservations with the relay's proof of work, cancel unused name signatures, fewer relay requests, the names relay in the privacy policy.
- Hybrid accounts ("Protected by two keys", hybrid signatures ECDSA + ML-DSA-44, transaction type 0x50) built in and hidden until the fork of each network: Testnet block 920,000, Mainnet block 840,000.
- Display: the popup screens fit without scrolling (Settings in tiles; recovery phrase, password, connected sites and About on their own screens); Send keeps the typed amount and recipient; Release stays visible on a name; the Active tag stays in view; large balances and long network names fit; Review shows the account and vault parts on their own lines; the proof of work of a name shows a bar and can be stopped; the OYS row says "In the account · +X in vault"; the vault sends to a wallet name; the Private page shows the checksummed address; better contrast, 32 px tap targets, no text under 11 px.
- With hybrid signatures on: the wallet's own Private and Chat pages keep working, app.oys.bio still gets the private pool unlock, names are taken, renewed and released from the account itself, a Quantum vault balance can be moved into the account, and the service keys of OysBio (Safe owners, co-signers, attestors, bridge validators, deployers) are never enrolled.

## 0.10.13 — not released (included in 0.10.15)

- Wallet names on Mainnet (OysBio Names 1.5.0): the first name is free and gasless, renewals are free, a further name costs 1,000 OYS once and never expires; Send accepts a name on Mainnet and shows the address read from the contract with "name verified on chain".
- Mainnet reservations are signed by the account and carry the relay's proof of work (the bits the relay states, at most 24; nothing is sent when it asks for more).
- Cancel unused name signatures (Mainnet, contract 1.5 or later).
- Testnet (Names 1.4.0) unchanged; messages follow what the 1.4.0 registry offers, and a request is refused with nothing signed when the registry cannot be read.
- Fewer relay requests: the wallet waits for the reservation's blocks and asks at most three times.
- Privacy policy: a row for the names relay.

## 0.10.12 — 2026-12-23

- Wallet names (Testnet): an optional name for an account, 5 to 10 letters (a-z) or digits (0-9) and nothing else (for example yourname), held on chain by OysBio Names. Pick one right after creating a wallet, or later from Accounts; Skip keeps the wallet exactly as it is, and a wallet without a name works the same everywhere.
- The name is shown in the header, the account list and Receive (large name, the full address under it, a copy button for each, the QR code of the address).
- Send accepts a name: the wallet reads its address from the contract, always shows the address next to the name with "name verified on chain", and warns the first time you send to a name.
- The first name is free to take and its renewal (every 365 days) is free: the account signs, the OysBio relay pays the fee. Any free name the account holds can be renewed free, one free renewal per account each year. Names that look alike (0/o, 1/l/i, 5/s, 8/b, rn/m, vv/w, cl/d) cannot both be taken, and a name never starts with 0x, so it cannot be mistaken for an address.
- Taking a name is two short steps: a hidden reservation, then the name itself a few seconds later, so nobody who sees the request can take the name first. Shorter names need more work from the device (5 characters: a few minutes; 8 to 10: a few seconds), for registering and for renewing.
- Only app.oys.bio and the OysBio explorers can ask the wallet to sign a names message, only for the built-in registry and for at most a day; the request window shows the site that asks.
- Names are NFTs (OysBio Names 1.4.0). Accounts, Manage names lists every name the account holds, with Make primary, Renew free, Transfer and Release. If the primary name runs out while the account holds a bought name, the wallet offers to make the bought one primary.
- Names 1.4.0: the first name is free; extra names cost 1,000 tOYS once and never expire. Buy another name is paid from the account, the price is shown before signing, and the wallet refuses to sign if it changed. A bought name shows "Never expires": no yearly fee, no renewal.
- Transfer asks for the new address twice and shows "After this, payments sent to <name> go to <new address>." The same warning shows when a site asks the wallet to move or approve a name.
- Mainnet shows nothing of names until its registry is live.

## 0.10.11 — 2026-12-23

- Private page: the prover checks every circuit file against SHA-256 values fixed in its own build (the same as circuits.json), as on app.oys.bio; a changed file is refused and nothing is proven.
- Quantum vault opens from Settings; the home screen has one balance (the total of the account and the vault), with no separate vault tab.

## 0.10.10 — 2026-12-23

- Privacy pools (Testnet): the key request of the privacy pool page (typed data PrivateBalance) is signed only for https://app.oys.bio, only with the exact fields and the pinned entrypoint, as the wallet's own object. Other sites and other forms of it, also as a text to sign, are refused.
- Private payments, chat payments and private adds refuse to send when the network fee is above the most the screen showed; the bridge caps its gas and shows its fee as "at most".
- A token transfer always shows the token contract; prices that could not be refreshed are marked as old, with the time they were read.
- Content security policy in the wallet window (connect only to the wallet itself) and the Private page (connect only to the two OysBio explorers), stricter than the manifest, which keeps https: for the RPC a user adds.
- Built-in contract addresses reconciled with chain/<network>/contracts.json and checked on chain (Multi-Send on both networks, holder and validator staking and the bridge swap on the Testnet).
- Quantum vault: version 0.2.0 (gas check after the call data is copied) is prepared with its own keys, and used only on a network where a reference vault is deployed and pinned. Deployed nowhere yet, so new vaults keep 0.1.1.
- Texts: "audited internally; an external audit will be commissioned once funding is available".

## 0.10.9 — 2026-12-23

- Plainer store texts: the listing now states every OysBio fee (2% on bridges, 0.01 OYS per private transfer, 5% on private withdrawals, the DEX protocol fee), the servers the wallet contacts, and the limits of the trial features.
- The Bridge screen states the OysBio fee before the routes are compared, not only in the review.
- A privacy policy text (store/PRIVACY.md), the same as oys.bio/wallet-privacy.

## 0.10.8 — 2026-12-23

- Total OYS: on OysBio Chain the home screen shows one total of the account and its quantum vault; a tap shows both parts.
- One Send from account and vault: Send OYS takes the amount from the account, the vault or both (Auto, or choose Account or Quantum vault). The review shows each part and one fee; Max knows the total and the fees of both transactions.
- The quantum vault signature leaves the browser only in the transaction itself, and the check for keys used on another device no longer passes when the explorer answer is incomplete.
- Bridge and swap refuse to send to your own quantum vault on a chain where it does not exist.
- tools/vault-lookup.mjs: a read-only check of a quantum vault against any RPC, for when the wallet refuses to sign.
- Chat groups (private and public) inside the wallet, as on app.oys.bio.

## 0.10.7 — 2026-12-22

- All networks: one list with the balances of every network, with one total on top. Picking a single network works as before. Sites keep seeing the network that is really chosen.
- The quantum vault now also runs on OysBio Mainnet, marked as a trial.
- Shorter texts on the Private and Chat screens; the warnings stay.
- Bridge routes from the intents provider use the same code as app.oys.bio.

## 0.10.6 — 2026-12-22

Fixes from an internal review of 0.10.5.

- Unlock opens the vault in the same queue as every other change of the vault, so a password change at the same moment cannot be undone by it.
- A transaction request remembers the account that asked for it, so an answer for one account is never used by another.
- Pages that are closing or only shown as a preview no longer start a request.
- A password change seals the chat inbox again with the new password.
- Texts of private transfers no longer name a number of validators.

## 0.10.5 — 2026-12-22

Fixes from an internal review of 0.10.4.

- Unlock: the vault upgrade to more password rounds changes the vault and the session key together; a failed step puts the old vault back.
- Names: the remaining invisible and formatting characters are removed.
- The popup and the side panel each remember their own last page.
- Rename refuses a malformed wallet number.
- Chat relay proof of work yields to the page and is limited to 20 bits.

## 0.10.4 — 2026-12-22

New: names and the side panel. Fixes from an internal review (register 12.4).

- Every account, an imported one too, and every wallet can be renamed: the pen beside its name under Accounts. An import
  (private key, keystore file, recovery phrase) can be given its name right away. Names stay in the encrypted vault;
  sites never see them.
- The side panel now holds the whole wallet (balances, Send, Swap, Accounts, Settings, Private and Chat), not only
  Private and Chat. The panel button is at the top of the wallet; Back in Private and Chat returns to the wallet in the panel.
- A fee above 1.25 times the one shown on the confirmation is never signed (it was twice).
- New vaults use 1,000,000 password rounds; an older vault is re-sealed with them at its next unlock.
- Notifications ignore blocks far ahead of the wallet's own node, and their ids are salted per device.
- Chat messages through the relay carry a small proof of work.

## 0.10.3 — 2026-12-22

Fixes from an internal review of 0.10.x (register 12.3).

- A web page that asks for your accounts no longer keeps the wallet unlocked: the approval window only looks at the
  wallet's state and does not count as use.
- A sign-in text with a stray control character is now checked like any other text, and a message hash is warned about
  every time. A request with an odd-length hex message is refused instead of being signed with a shifted prefix. A
  request from the opaque origin "null" is refused.
- Confirm waits until a fee limit is known, so a slow or failed fee preview can no longer send without a limit.
- A stalled download of the proving key gives up after 15 minutes and no longer keeps the wallet unlocked.
- Seaport bulk orders are now put in words (up to 40 levels deep) before you sign.
- The side-panel button asks before it closes the window while a private list is being paid.
- Send, Send NFT, Swap and Revoke are bound to the account shown in the confirmation; another account chosen meanwhile
  is refused.
- Notifications are kept per account, and the badge counts all accounts.
- The chat key code is the same as the explorer's.
- A chat key is made only from a signature of the account itself (the signer is checked).

## 0.10.2 — 2026-12-21

Fixes from an internal review of 0.10.x.

- The wallet locks on time again while Chat or Private stays open. The page marked what had been read every 30 seconds,
  and that counted as use, so a page left open (in the side panel, for example) kept the wallet unlocked. Only what you
  do on the page counts now.
- Before a private message is locked, the receiver's chat key from the explorer is checked against the chat contract
  through the wallet's own node, so a server that handed out another key could not read it.
- A chat transaction is sent from the account shown in its confirmation; when another account was chosen meanwhile, it
  is refused. A chat key that an account publishes must be its own. The page sends only to the chat contract and the
  private vault of its network.
- Notifications: one look at a time, so a slow one is never overtaken; the relay's list is read back to what was seen,
  page by page; your own messages are never announced, also when the explorer is slow; the private balance is read
  again only when the private book has changed. Several new items make one alert, and an alert names neither the
  writer nor the amount of what is private. When Chrome closes the wallet while it asks for the alerts permission,
  the permission still turns the alerts on.

## 0.10.1 — 2026-12-21

- Chat inside the wallet opens by itself while the wallet is unlocked, also from a notification: the wallet signs the
  fixed text of the chat keys for its own page without a question, so Open chat was one more click. It never presses
  Publish chat key, which is a transaction you confirm. A locked wallet still waits for Open chat.

## 0.10.0 — 2026-12-21

Private and Chat inside the wallet, and notifications of what comes in.

- **Chat** is new on the home of OysBio Chain, next to **Private**. Both open in the wallet's own window: no tab and no
  website. Back returns to the home; Private and Chat switch at the top; a button moves the page into the browser's side
  panel. A page left open less than ten minutes ago opens again when the wallet does.
- Chat writes public messages (plain text on the chain) and private messages (locked for the receiver and the writer on
  this computer). Private messages without coins go through the OysBio relay, which takes them from the store copy of
  this wallet. The chat key is signed for the wallet's own page, app.oys.bio and the OysBio explorers only, word for
  word, and the page may call two functions of the chat contract, each shown first with its fee.
- **Notifications**: every minute the wallet looks for new public and private messages and, every two minutes, for
  private transfers to the selected account. A count on Chat and Private, a line on the home, a number on the wallet's
  icon, and a list under Settings, Notifications, where a message opens its conversation. Private ones are found only
  while the wallet is unlocked. Nothing of it names an address or holds text on disk.
- Alerts of the computer are optional: Chrome asks for the permission when you turn them on, never at install or
  update, and an alert never shows the text of a message.
- The pages of the explorer get a time limit, so a slow answer shows an error instead of waiting for ever.
- New permission `sidePanel`; `notifications` is optional. Chrome 116 or newer.

## 0.9.2 — 2026-12-21

An internal review of what a site may ask the wallet to sign.

- A request is read by the wallet itself before anything is shown: whole addresses, and the whole data of a call when
  you ask for it. A request the wallet cannot draw can still be rejected and never blocks the others.
- Typed data that gives something away (a permit, Permit2, a market order) is put in words: who may take which token,
  how much and until when, one line for each entry, the dangerous ones first. Only the signed fields choose these words;
  an extra field outside the signature changes nothing.
- A market order names its start amount and its end amount, and which items it offers: one NFT, any item of a group,
  or any item of the collection.
- Every entry of a long batch counts for its summary, so a dangerous one at the end is still named first.
- A call written in capital letters gets the same words as the same call in small letters, and its approvals are
  recorded.
- An unlimited approval stays "an unlimited amount" even when the network's answer about the token is wrong or missing,
  and only a number that fits an NFT can be read as one.
- A request that gives two different data fields is refused.
- The fee the screen shows is the limit: Confirm waits for it, and the wallet never signs more than twice of it, also
  for the bridge, the private page and the quantum vault. Where no whole fee could be shown (an approval first, a swap,
  a revoke, a fee that could not be estimated), the price of gas is the limit in the same way.
- A request is confirmed once: not a second time from another window. Only what the wallet reads of a request is kept.
- A sign-in text for another site is refused on the sites of OysBio and shown in red elsewhere.
- Addresses of networks that use base58 are checked with their check sum, so one wrong letter is not an address.
- Content scripts cannot read the wallet's storage.

## 0.9.1 — 2026-12-20

An internal review of the private page, before 0.9.0 reached anybody through the store. 0.9.0 was not published.

- A list that is cut off in the middle (the wallet locks, another account is chosen, the page is closed by mistake) is
  kept in the open page for the same account, with the number of wallets that are paid. The rest can be saved as a file.
- Wallets of a list that got the same amount from you in the last seven days are named before anything is sent, so the
  same file does not pay somebody twice.
- Exactly the lines that an order has paid leave the list, also when the list is changed or a file arrives meanwhile.
- An amount such as 1.500, which is one and a half in some countries and fifteen hundred in others, is asked about.
- The label "To" no longer changes a private transfer into a withdrawal to your own wallet.
- The page knows the disclosure keys that OysBio has announced, and seals nothing to another one before you agree.
- It does not send with a state that is older than three hours or older than one it has seen before, and limits how long
  an order is valid by itself.
- The short description of the extension no longer lists networks.

## 0.9.0 — 2026-12-20

Private transactions inside the wallet, and a new look. 0.8.0 was not published; what it changed is in this version.

**Private transactions**

- Private opens a page of the wallet itself, for OysBio Chain and the Testnet: open a private address, add, send to one
  wallet or to many (type them, paste a list or choose a file), withdraw, and read your history.
- A long list is paid to its end: working on the page and every proof count as use of the wallet, so it does not lock
  itself in the middle. An idle wallet locks after the time you chose, and the page closes the balance.
- The proofs are made on your computer. The page signs with the account of the wallet directly, so no website gets the
  key of your private balance. The programs that make the proofs are part of the package and are the published ones,
  byte for byte; the proving keys are loaded from the OysBio explorer and checked against their SHA-256 first.
- A withdrawal costs 5% of the amount and 0.01 OYS (since 20 December 2026, 12:00 UTC), a private transfer 0.01 OYS, or
  0.1 OYS for up to 31 wallets at once. Adding costs the network fee only. The fee and what arrives are shown before you
  sign.
- Private from the public, the explorer and the validators. Not anonymous: an offline disclosure key can open a single
  transfer when the law requires it. Adding and withdrawing are ordinary, visible transactions. On OysBio Chain this is
  an optional trial with a limit for all balances together. Not externally audited yet.

**Accounts and Send**

- Every account has its own Copy button: its address can be copied without switching to it.
- Every account has its own mark, two linked rings in colours that its address decides.
- Send starts with the amount and shows what it is worth. Your other accounts and the last addresses this wallet paid
  are one tap away. Only payments made by this wallet are offered, never addresses from the explorer's list, because a
  stranger could place a look-alike address there.
- The wallet says who an address is: your own account, an address this wallet has paid before, or a first payment.
- Before you confirm, the review shows the whole address in two lines, with its first and last characters set off, the
  fee and the total. Edit goes back without losing anything.

**Look**

- The night look of oys.bio: one dark design in every browser setting, larger balance, calmer lists, and the chain of
  metal and glass rings behind the balance. The film is part of the package; it stands still if your system asks for
  less motion.

No new permission. The content security policy now allows WebAssembly (`wasm-unsafe-eval`) and a worker from the
package, for the proofs, and films from the package.

## 0.8.0 — 2026-12-17

Private transactions, on the OysBio Testnet and, as an optional trial until June 2027, on OysBio Chain. They run in the OysBio App
(https://app.oys.bio/shielded, Testnet: https://app.oys.bio/testnet/shielded), which makes a zero-knowledge proof in your browser for
every transfer. Private from the public, the explorer and the validators. Not anonymous: an
offline disclosure key can open a single transfer when the law requires it. Not externally audited yet.

- The text that opens your private balance has its own screen: "Open your private balance on this site?". Its signature
  can spend that balance, so the wallet signs it for https://app.oys.bio only, and only word for word; from any other
  site it is refused, in any spelling or encoding.
- The registration of a private address is signed for the app only. The wallet builds the object itself from its fields
  and says what it does: others can then pay this account privately.
- A balance of version 1 can be taken back with one signature, only to the same address. A text with another destination
  is refused, because the balance could go to somebody else.
- The Private screen says that version 1 has ended, that every balance was moved, and opens version 2 in the app.
  Nothing of version 1 is signed any more once version 2 is open.
- The address of the private vault is refused as a recipient on every other network, and for tokens and NFTs. On the
  Testnet less than 1 tOYS to the vault is refused too, because the validators do not count it, and so is a transfer to
  it from the quantum vault.
- On OysBio Chain the request says that the balance holds real coins, and names the network that stands in the order itself, not
  the one the wallet happens to be on. What waits in the vault under an address is signed back to the same address only.
- The vault of OysBio Chain is refused as a recipient of a plain transfer, with the reason: coins are added in the app, after a
  private address is open. On other networks, and for tokens and NFTs, that address is refused because they would be lost.
- No new permission. The Private screen works with the Testnet; on OysBio Chain it points to the app.

## 0.7.5 — 2026-12-12

Sites are connected per account (security review OYS-262).

- A site is connected for the account that was selected when you approved it. Before, one approval let every
  connected site see whichever account you selected later, so a site could link your addresses to each other.
- When you choose another account, a site that was not connected for it sees no account. To use the site with that
  account, connect again while it is selected.
- A signature or transaction a site asked for is refused if, before you confirm, you switch to an account the site is
  not connected for. Nothing is signed or sent.
- Sites connected with 0.7.4 or earlier stay connected, for the account in use the first time the site asks again;
  the other accounts stay hidden from them.
- The Connected sites list shows the sites of the selected account; Disconnect removes the site for every account.

## 0.7.4 — 2026-12-09

Fixes to the quantum vault from a second internal read of 0.7.3 (testnet only; the vault is not audited yet).

- The journal of each vault now also keeps the highest key the browser has ever used. It only grows, so a key never
  signs again once used, even if its record has been pruned or an RPC reports an older state of the vault. Before,
  the vault screen pruned the journal by the nonce the RPC reported, which a dishonest RPC could have used to obtain a
  second signature from a live key.
- The journal is stored per vault and written only by the vault actions, one at a time; the vault screen only reads
  it, and "Erase this wallet" waits for a vault transfer that is being signed.
- Before a key signs for the first time, the wallet looks for a signature of that key that is already public (the
  pending block and the vault's last transactions on the explorer): one sent from another browser or device that did
  not run becomes the transfer under "Send it now", and a different transfer is refused. If the explorer cannot be
  reached, nothing is signed.
- The testnet's genesis block is part of the vault keys and is checked against the RPC, so a restart of the testnet
  from a new genesis never brings back keys that have signed on the old chain.
- A transfer is signed only by the vault the review showed. The minimum gas of the call inside the vault follows the
  call's own estimate (1.5 times, at most 3,000,000). "Send it now" is refused while the first send is still waiting.
- Uses `OysBioQuantumVault` 0.1.1, which no longer copies the return data of the call it makes (a contract returning
  a very large buffer could otherwise have blocked a signed transfer). Vaults made by 0.7.3 have other addresses and
  are not shown.

## 0.7.3 — 2026-12-09

Quantum vault, on OysBio Chain Testnet only (the vault contract is not audited yet).

- Settings, Quantum vault (and the footer of the home screen on the testnet): a vault contract whose only key is a
  hash-based one-time signature (Winternitz, w = 16, over keccak256), the scheme of `OysBioQuantumVault` 0.1.0 in
  the OysBio Chain repository. No elliptic curve is involved in its key.
- The vault and its keys come from the recovery phrase: one master per network, derived from the BIP-39 seed with
  hashes only, and the vault is deployed through CreateX (CREATE2), so the same 12 words give the same vault address
  on any computer. Nothing new to write down; the master is never stored.
- Every transfer is signed by the next one-time key and names the key after it. The wallet keeps a journal per vault
  and never lets a key sign two different transfers; a signed transfer that has not run yet is shown with
  "Send it now". The journal holds no secret and is kept when the wallet is erased.
- Before anything is signed, the transfer is checked from the vault's own address (balance, token transfer); the
  signature is checked against the key on chain and simulated before it is sent. The selected account pays the
  network fee and has no power over the vault.
- On other networks the screen explains that the vault is testnet only. Unit tests: test/quantum.test.mjs.

## 0.7.2 — 2026-12-03

Fixes from the ninth internal security review (revision 9.4, OYS-256 to OYS-261 and OYS-263).

- Send, Swap and Revoke stay bound to the network they were reviewed on. If the wallet moves to another network,
  the background refuses the action and the popup redraws the screen for the new network.
- A result from an approval goes only to the page that asked: the content script forwards only the ids it sent
  itself, and requests from a page that has since changed are dropped.
- Across and deBridge transaction data is read in full (recipient, token, minimum amount, handler, order,
  forwarder); anything that does not match the quote is refused.
- A web page can no longer keep the wallet from locking itself.
- Confirm is held for one second on each new approval screen and when the window regains focus, so a double click
  cannot approve the next request.
- The signing screen shows the account and the network, explains Permit, Permit2 and Seaport messages, marks
  hidden characters, warns before signing a bare 32-byte hash and checks addresses again.
- Network names that imitate built-in networks, and localhost RPC addresses sent by a site, are refused; you can
  still type a localhost RPC yourself.
- Install from the Chrome Web Store only; installs from the store update themselves.

## 0.7.1 — 2026-12-02

- A site that is not connected and asks to switch to a network the wallet knows (an "Add to wallet" button, for
  example on oys.bio) now gets a "Switch network?" screen: the user decides, and the site still sees no address. It
  used to end in "This site is not connected". A connected site switches as before.

## 0.7.0 — 2026-12-02

- Values in money: each balance shows its value at the market price and its 24-hour move, and the card at the top
  shows the total on the network in use with how much it moved today.
- Settings › Show values in: US dollar, rupiah, euro, Singapore dollar, ringgit, yen, pound, Australian dollar, yuan
  or won.
- Prices come from CoinGecko through the OysBio explorer (`GET https://explorer.oys.bio/api/prices`); only the list of
  coins is asked for, never an address. ETH, BNB, USDC, USDT, DAI, WETH and WBTC are priced on every built-in network;
  test coins have no value, and OYS shows "No market price yet" until an OysBio DeFi pool pairs it with a stablecoin.
- `src/core/market-assets.json` and `src/core/portfolio-core.js` are the files of the Portfolio page of the OysBio App.

## 0.6.3 — 2026-12-01

Fixes from the seventh internal security review (revision 9.2, OYS-217 and OYS-219).

- A transaction or token request from a site stays bound to the network it was asked on, and the confirmation shows
  that network. If the wallet moves to another network while the confirmation is open, the screen says so, Confirm is
  locked and nothing is sent: the site has to ask again. Versions 0.5.0 to 0.6.2 sent the approved transaction on the
  network the wallet had moved to.
- A transaction whose `chainId` is not the network of the wallet is refused (error -32602).
- The network menu links only to `https` block explorers.

## 0.6.2 — 2026-12-01

On wallet.oys.bio for a few hours, then replaced by 0.6.3; no download here.

- A network picker in a sheet: search, the networks, custom networks and test networks (which can be hidden), with a
  menu per network to edit its RPC, open its block explorer or remove it.
- Each built-in network shows its own logo, bundled in the extension (source and trademark note in
  `src/icons/CHAIN-LOGOS.txt`).

## 0.6.1 — 2026-12-01

Fixes from the fourth internal security review (revision 8.9, OYS-195 to OYS-202).

- Only a connected site can switch the network of the wallet (`wallet_switchEthereumChain`, and
  `wallet_addEthereumChain` for a network the wallet knows); other sites get the standard answer 4100.
- A network you add, or a site proposes, cannot take the name of a built-in network.
- Bridge: an amount being typed is kept while the balance and the transfers load, and after a transfer is sent the
  amount and the routes are cleared.
- Bridge: Across answers on the usual paths are decoded and checked in full (the destination chain, the payer, the
  amount and the pool), and a route whose cost cannot be priced is never marked best price.

## 0.6.0 — 2026-11-30

- Bridge between chains inside the wallet, without opening a website: from Base, Ethereum, Arbitrum, BNB Chain or
  Robinhood Chain to any of them, or to Solana, TRON and Dogecoin.
- Bridge: Relay, Across, deBridge and Intents are asked at once and shown with what arrives, the cost and the
  time; the best price and the fastest are marked. Review, then Confirm: the wallet signs and sends on the origin chain
  itself. A token is approved for exactly the amount.
- Before signing, the wallet checks the router's answer: the asset and the amount, that the transaction goes to that
  router's contract built into the wallet, that it carries this wallet and the recipient, and the value. A route that
  would cost more than 5% cannot be chosen; a quote is good for two minutes and is used once.
- Private: Intents' confidential swap. The wallet checks the quote against Intents' own signature and pays
  its one-time deposit address.
- Transfers are followed until they are delivered. The balance on the origin chain is read with a Max button.
- src/core/smart-bridge.js, xchain-client.js and pins.js are the files of the OysBio app's Bridge page.

## 0.5.0 — 2026-11-30

- Other networks: Ethereum, Base, Arbitrum One, OP Mainnet, BNB Smart Chain and Robinhood Chain are built in. Pick the
  network at the top; the coin and the tokens you add are read straight from the network's RPC, and Send and Receive
  work there as on OysBio Chain.
- Add any EVM network (Settings, Networks): name, RPC, chain ID, coin symbol and an optional explorer. Before it is
  saved, the wallet asks the RPC for its chain ID and refuses an RPC that answers for another chain. Up to 20 networks.
- Change the RPC of any network, the built-in ones included, and set it back to the built-in RPC with an empty field.
- Sites can propose a network with `wallet_addEthereumChain`: the wallet shows it and adds it only after approval
  (coin with 18 decimals only). `wallet_switchEthereumChain` switches to every network the wallet knows.
- RPC addresses must use HTTPS; plain HTTP is allowed only to localhost and 127.0.0.1 (a node on your own computer).
  The extension's content security policy now allows `connect-src https:` for that reason. Host permissions are
  unchanged (the four OysBio servers).
- The token list found for you, NFTs, the explorer history, the permissions scan and Swap stay on OysBio Chain. On
  other networks the Activity tab lists what you sent from this wallet.

## 0.4.2 — 2026-11-30

- Bridge on the home screen: the private bridge between other chains on Mainnet (Intents), read from the explorer
  and opened in the OysBio app; the wallet itself sends nothing for the bridge.

## 0.4.1 — 2026-11-30

- Bridge screen: status, chains and fee of the OysBio private bridge, with a link to the OysBio app.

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
