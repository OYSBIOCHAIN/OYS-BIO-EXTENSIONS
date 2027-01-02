# OysBio Wallet for iPhone

The extension in `wallet/src`, in a small native app, built on the same plan as the Android app in `wallet/android`. The scripts of `wallet/dist`
go into the app byte for byte; this folder adds what Chrome gives to an extension: the `chrome.*` calls, a place for the windows, and a browser
for the sites that use the wallet. Swift and UIKit with Apple's WebKit, no packages of others. iOS 16.4 or later, iPhone.

| Folder | What |
| --- | --- |
| `web/` | `bridge.js` (the wire between the app and `android/web/shim.js`, which is used unchanged), `ios.js` and `ios.css` (what WebKit needs besides), `worker.js` (around `private-worker.js`), `site.js` and `page.js` (around `content.js` and `inpage.js`, for each site) |
| `rules/` | `Router` (who sent what, and who gets the answer), `Net` (the five OysBio hosts), `Store` (the file on the iPhone), `Address` (the address bar). Foundation only, tested without an iPhone |
| `app/` | `MainController` (the pages, the browser, the system's windows), `Screen` (the app's own rows), `OwnPage` and `SitePage` (one WebView each), `Assets` (the private origin), `App` (start, and the cover), `Door` (for tests, not in the release) |
| `test/` | `unit/` (the rules), `ui/` (the app on an iPhone of the simulator), `tell.mjs` (results for the page of the run) |
| `out/` | results; not part of the sources |

## Build

Needs a Mac with Xcode 26 and Node 22.

```
cd wallet
npm ci --ignore-scripts
npm run build:store
node ios/build-www.mjs
open ios/OysBioWallet.xcodeproj
```

The version comes from `src/manifest.json`; the build number is made from it as on Android (0.10.27 is 10027). `node ios/build-www.mjs --check
<OysBioWallet.app>` compares the scripts in a built app with `wallet/dist`.

## Test

```
cd wallet/ios
swiftc -swift-version 5 rules/*.swift test/unit/main.swift -o out/unit && out/unit [live]
TEST_RUNNER_OUT=<folder> TEST_RUNNER_PARTS="start platform create site lock touches pages camera large held" \
  xcodebuild -project OysBioWallet.xcodeproj -scheme OysBioWallet -destination 'platform=iOS Simulator,name=<iPhone>' test
```

The workflow `iPhone app` does both on GitHub, on a small and a large iPhone and on the oldest iOS (16.4, 18 and 26), and runs the release build as
well. It takes the pictures itself (`simctl`), because XCTest ends a whole test when one of its own pictures is late. Use a new simulator: the test makes
a wallet of its own. When XCTest itself gives up because the computer answers it too late, and no check had failed, the workflow runs the whole test
once more and writes that down in the page of the run. A balance or a proving key that comes late is written down too, with what the app and the
computer say about that server; one that does not come is a failure. A touch counts only when the page got its click.

A simulator cannot show some things; they need a real iPhone before a release: the file protection while the iPhone is locked (the simulator has
none), a QR code in front of the camera, a real call or switch to another app in the middle of a request, and the speed of the proofs.

## Rules of the app

- The open wallet is only in the memory of the background page. When the app or the process of that page ends, the wallet is locked.
- The wallet's pages have the origin `oysbio-wallet://localhost`. WebKit does not let an app answer for an https address; it gives the host
  `localhost` the rights of a secure page (crypto.subtle, camera), and no server is asked for it. The security policy is the one of Android.
- A site runs with a data store of its own. `content.js` runs in a content world of its own, as in Chrome: the page cannot see it, nor the handler of
  the app. `inpage.js` runs in the page. Both only in the main frame of https pages. `Router` takes the origin from WebKit
  (`WKScriptMessage.frameInfo.securityOrigin`). An answer goes back through the reply of that one message, and a later result names its document.
- A page of the wallet never gets the box, the vault or its key: `shim.js` answers from the background page and leaves them out.
- The five hosts of the extension's `host_permissions` are read by `Net`, https only, without cookies, redirects or an `Origin` header. Everything
  else goes through WebKit with the usual rules for other origins.
- The wallet's file is in Application Support, left out of every backup (iCloud and computer), with complete file protection: it cannot be read while
  the iPhone is locked. The data of WebKit is left out of backups too.
- Keyboards of other apps are not offered. A copied secret stays on this iPhone and leaves the clipboard after a minute.

## What iOS does differently from Android

- **Screenshots cannot be refused.** iOS has no switch for that. The app covers itself in the app switcher and while the screen is recorded or
  mirrored, and says after a screenshot of the wallet that the picture is in Photos.
- Back is a swipe from the left edge. On a request it means no, as closing its window does in Chrome.
- The wallet stands upright; the browser turns with the iPhone.
- Cookies of sites stay between starts from iOS 17. Before that WebKit has no second store on the disk, so they last until the app ends.
- A tap on a link of a site can open another app, when that app has claimed the address (universal links). No open interface of WebKit stops this.
- On the home screen of the wallet nothing closes the app; an iPhone app does not close itself.

## Before the App Store

Nothing here is signed or sent. What the review of Apple can ask about, most serious first:

- **3.1.5 (cryptocurrencies).** Wallets are accepted only from a developer account of an **organization**. Swap and Bridge are an exchange in the words
  of the rule: they need the permits of each country where the app is offered, or must be left out of it there. Nothing in the app may offer or
  link to a sale of OYS (rule on coin offerings); the start page of the browser links to `app.oys.bio`, which has to be looked at for that.
- **3.1.1 (in-app purchase).** Mail storage, wallet names and the plans of oysbio.com are digital services paid with OYS inside the app. Apple asks for its own
  payment for these. The safe way is to leave the purchase out of the iPhone app.
- **1.2 (content of users).** Chat and email need a way to report a message, to block a person, and a contact. The chat has Hide and Mute, and
  neither Block nor Report.
- **5.1.1 (v).** When an account can be made in the app (email), it must be possible to delete it in the app. No such button was found in `src/`.
- **4.2, 4.7, 2.5.2.** The app is no wrapped web site: all code is inside it, keys and signing work without a server, and the scanner, the browser and the
  file windows are native. Nothing that changes the app is downloaded: the proving keys of private transactions are data, checked by SHA-256.
  The start page names four sites, and they are opened as web pages (2.5.6: WebKit).
- **Encryption.** App Store Connect asks about it; the app uses more than the system's own (secp256k1, post-quantum signatures, zero-knowledge proofs), all
  published algorithms. `ITSAppUsesNonExemptEncryption` is not set: the owner answers that question.
- **Privacy.** `PrivacyInfo.xcprivacy` names the public address, its transactions, and mail and chat messages as linked and used for the app alone. The owner
  compares it with the privacy policy. The privacy answers in App Store Connect must say the same.
- **Words.** Screens of the extension speak of "this browser" and "this computer", and the scanner of "the camera icon in the address bar". They come from `src/` and are
  unchanged here; the review can see them as unfinished.
