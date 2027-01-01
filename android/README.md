# OysBio Wallet for Android

The extension in `wallet/src`, in a small native app. The scripts of `wallet/dist` go into the APK byte for byte; this folder adds what Chrome
gives to an extension: the `chrome.*` calls, a place for the windows, and a browser for the sites that use the wallet.

| Folder | What |
| --- | --- |
| `web/` | `shim.js` (the `chrome.*` calls), `core.html` (the page that runs `background.js`), `page.js` (around `content.js` and `inpage.js`, put into each site), `android.css` |
| `java/bio/oys/wallet/` | `MainActivity` (WebViews, permissions, Back), `Screen` (the app's own rows), `Router` (who sent what, and who gets the answer), `Net` (the five OysBio hosts), `Store` (the file on the phone), `Assets` (the private origin), `WalletView` |
| `res/`, `AndroidManifest.xml` | icon, colours, network and backup rules |
| `test/` | `UnitTest.java` (Router and Net), `web.test.mjs` with `TestHost.java` (the pages in Chrome around the real Router), `device.mjs` (the app on a running Android) |
| `out/` | results; not part of the sources |

## Build

Needs the Android SDK (build-tools 36.1.0, platform android-36), a JDK 17 and Node 22. No Gradle.

```
cd wallet
npm ci --ignore-scripts
npm run build:store
node android/build-apk.mjs
```

`JAVA_HOME` names the JDK, `ANDROID_HOME` the SDK (else `%LOCALAPPDATA%\Android\Sdk`). The result is
`android/out/oysbio-wallet-<version>-unsigned.apk`, aligned. On the same system the same sources give the same file.

## Sign

```
node android/build-apk.mjs --sign <keystore> <alias> <file with the password>
```

gives `android/out/oysbio-wallet-<version>.apk` with the signatures v2 and v3 and prints the certificate. Android takes an update only with the
same key and a higher version, so the release key must never be lost. versionCode is made from the version: 0.10.27 is 10027.

## Test

```
node android/build-apk.mjs --www
mkdir -p android/out/test        (json.jar = org.json:json:20240303 from Maven Central, for the tests only)
javac --release 11 -encoding UTF-8 -cp android/out/test/json.jar -d android/out/test android/java/bio/oys/wallet/{Router,Net}.java android/test/*.java
java -cp "android/out/test:android/out/test/json.jar" bio.oys.wallet.UnitTest [live]
node android/test/web.test.mjs [folder for pictures]
```

`OYS_BROWSER` and `JAVA` name the programs. These tests do not run `MainActivity`, `Screen`, `Assets`, `Store` or a real WebView.
`test/device.mjs` does: it drives the app over adb on an emulator, with touch, typing, a real site, the camera and the real network. The workflow
`Android app` runs it on Android 10, 15 and 16; how to run it by hand is written at its top.

## Rules of the app

- The open wallet is only in the memory of the background page. When the app or its process ends, the wallet is locked.
- A site runs in its own WebView profile: other cookies, other storage, another process. It reaches one object that takes text; `Router` accepts
  it from the main frame of an https page only and adds the origin that the WebView reports.
- A page of the wallet never gets the box, the vault or its key: `shim.js` answers from the background page and leaves them out.
- The five hosts of the extension's `host_permissions` are read by `Net`, https only, without cookies and without an `Origin` header. Everything else goes
  through the WebView with the usual rules for other origins.
