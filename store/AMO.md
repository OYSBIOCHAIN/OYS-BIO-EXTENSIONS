# OysBio Wallet: Firefox Add-ons (addons.mozilla.org)

Since 0.10.8 the wallet is offered in the Chrome Web Store and on Firefox Add-ons (AMO). Brave and Opera install from
the Chrome Web Store. There is no Edge listing (owner, 23 December 2026).

## Packages

    cd wallet
    npm ci
    npm run build:store
    node pack.mjs stores        # release/oysbio-wallet-<v>-store.zip            Chrome Web Store
                                # release/oysbio-wallet-<v>-firefox.zip          Firefox Add-ons (upload this one)
                                # release/oysbio-wallet-<v>-firefox-source.zip   Firefox source package (the code is built)

The Firefox package is the Chrome package with another `manifest.json` (`tools/stores.mjs`, `firefoxManifest`):
background scripts (`"type": "module"`) instead of a service worker, no `side_panel` and no `sidePanel` permission,
no `minimum_chrome_version`, and `browser_specific_settings.gecko`: id `wallet@oys.bio` (never change it once listed),
`strict_min_version` 128.0 (content scripts in the page's own world), and `data_collection_permissions` required
`financialAndPaymentInfo` and `personalCommunications` (the same answers as the Chrome privacy form: addresses and
transactions go to the RPC, chat messages to the chain; no telemetry). The code needs no change for Firefox: the side
panel button only shows where the browser has a side panel, and the alerts only where `notifications` exists.

## Publishing

- **Automatic** (from the first update on): a pushed `v*` tag runs `.github/workflows/publish-firefox-amo.yml`, the same
  way as the Chrome workflow. Repository secrets: `AMO_JWT_ISSUER`, `AMO_JWT_SECRET` (Developer Hub, Tools, Manage API
  Keys). Only the publish job reads them, in the `production` environment. While the add-on is not on AMO yet the job
  stops with the message "The first listing is made once by hand".
- **From this computer**: `node scripts/amo-submit.mjs` (dry run: checks the two ZIPs and `store/amo-metadata.json`,
  sends nothing), `--validate` (AMO validation only), `--submit` (new listed version), `--submit --create` (the first
  listing from the API). It reads `keys/mainnet/key-amo` only with `--validate`/`--submit` and never prints it.

## First listing by hand (what the owner clicks)

1. https://addons.mozilla.org/developers/ , sign in, **Submit a New Add-on**.
2. **On this site** (listed), Continue.
3. Upload `oysbio-wallet-<v>-firefox.zip`; tick Firefox only (not Android); wait for the validation, Continue.
4. "Do you need to submit source code?" **Yes**, upload `oysbio-wallet-<v>-firefox-source.zip`, Continue.
5. Listing: Name comes from the package. Summary, Description, Categories (**Other**), Homepage and Support website
   (**https://oys.bio**): copy them from `store/amo-metadata.json`. Leave the support e-mail empty.
   License: **MIT**. Privacy policy: tick "This add-on has a privacy policy" and paste the text of
   https://oys.bio/wallet-privacy (AMO wants the text, not a link).
6. "Notes to Reviewer": paste `version.approval_notes` from `store/amo-metadata.json`. Release notes: `version.release_notes`.
7. **Submit Version**. AMO reviews it (often a few days for built code). After that, tags publish the next versions.
8. Icons and screenshots: Edit Product Page, Media. Icon from `src/icons/icon-128.png`; screenshots
   `store/screenshot-*.png` (1280x800 works; AMO shows them scaled).

## Limits checked (AMO, 23 Dec 2026)

- Summary at most 250 characters (ours: the manifest description, 132). Description: no limit that matters; a few
  HTML tags (`<b>`, `<i>`, lists, links) are allowed, newlines are kept.
- Categories: up to two for extensions; ours is Other.
- Do not name the networks in rows (same rule as the Chrome refusal "Yellow Argon").
