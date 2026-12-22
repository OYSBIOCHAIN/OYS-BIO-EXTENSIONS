# OysBio Wallet on Firefox Add-ons: appeal and reply to the reviewer

Decision of 23 December 2026: add-on 3179170 (OysBio Wallet, guid wallet@oys.bio) disabled under Acceptable Use,
"Blocked: Deceptive or misleading". Reference 01a29f18-648a-7e61-87b5-1a9f1ac612d0.

Appeal form (the owner sends it, signed in to the developer account):
https://addons.mozilla.org/abuse/appeal/01a29f18-648a-7e61-87b5-1a9f1ac612d0/

Paste the text between the lines. Each text is in English and stands on its own.

## 1. Appeal

---

Hello,

We are appealing the decision to disable OysBio Wallet (add-on 3179170, wallet@oys.bio), reference
01a29f18-648a-7e61-87b5-1a9f1ac612d0.

What the add-on is. OysBio Wallet is a self-custody wallet for OysBio Chain, the blockchain of the OysBio project
(https://oys.bio), and for other EVM networks. It is our own product, not a copy or an imitation of another wallet: the
same team runs oys.bio, the OysBio explorer and the OysBio RPC servers, and the same wallet has been listed in the Chrome
Web Store since December 2026. The full source is public under the MIT license at
https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS, and the package is built from it with fixed timestamps, so the
source package rebuilds a byte-identical ZIP. No code is loaded remotely, and the keys never leave the browser.

Where the listing fell short. The email does not say which part was deceptive or misleading, so we reviewed the listing
and the add-on as a strict reader would. We found places where the listing said too little:

- It did not state that the wallet takes an OysBio fee of 2% on bridge transfers. The wallet showed it in the review
  screen, but not in the listing or before the routes were compared.
- It named the private transfer and quantum vault features without saying clearly that they are trials, what they
  cost, and that the private transfer service checks the user's country.
- It said "No tracking" without listing the servers the wallet contacts, including the once-a-minute check for new
  messages that is on by default.
- The privacy policy text we pasted was written for the Chrome Web Store and still referred to Chrome.

What we changed (version 0.10.9, ready to submit):

- The listing now states every fee (2% on bridges, 0.01 OYS per private transfer, 5% on private withdrawals, and the
  DEX protocol fee of 0.05% inside the 0.30% pool fee), every server the wallet contacts, and the limits of the trial
  features. It makes no security, earning or price claims.
- The Bridge screen states the 2% OysBio fee before the user compares routes, not only in the final review.
- A new privacy policy text that applies to Firefox, matching https://oys.bio/wallet-privacy.
- The manifest summary describes only what the wallet does on each network. The Firefox manifest declares
  data_collection_permissions (financialAndPaymentInfo, personalCommunications) and requires Firefox 140, or 142 on
  Android, the first versions that read that key.

If something else made the add-on look deceptive, please tell us what it is and we will correct it. We are ready to
submit 0.10.9 for review as soon as you allow it.

Thank you,
The OysBio team

---

## 2. Reply to the reviewer (review history of the version, or "Notes to Reviewer" of 0.10.9)

---

Thank you for the review. Version 0.10.9 answers the "deceptive or misleading" finding:

1. Fees: the listing now states every OysBio fee: 2% on bridges, 0.01 OYS per private transfer, 5% on private
   withdrawals, and the DEX protocol fee (0.05% inside the 0.30% pool fee). The Bridge screen shows the 2% before routes
   are compared, and every review screen shows the fee before the user confirms.
2. Trials: private transfers and the quantum vault are described as optional trials. We state their limits: not
   anonymous, not audited externally, a country check on the private service, and a cap on Mainnet.
3. Data: the listing and the privacy policy name every server the wallet contacts and what it sends.
   data_collection_permissions declares financialAndPaymentInfo and personalCommunications. There is no analytics or
   telemetry.
4. Code: the source package rebuilds the submitted ZIP byte for byte (Node.js 22: npm ci, npm run build:store, node
   pack.mjs firefox). The same source is public at https://github.com/OYSBIOCHAIN/OYS-BIO-EXTENSIONS, tag v0.10.9. No
   remote code; the only downloaded files are proving keys (data), checked against SHA-256 values in the package.

Test steps on the OysBio Testnet (no real value) are in the Notes to Reviewer. If anything is still unclear or should be
worded differently, please say what, and we will change it.

---
