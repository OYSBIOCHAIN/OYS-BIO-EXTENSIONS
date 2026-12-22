// The packages for each browser store (0.10.8): Chrome Web Store takes the dist folder as is; Firefox
// (addons.mozilla.org) takes the same files with its own manifest, plus a source package because the files are built.
// Pure functions (no file access): pack.mjs reads and writes, test/stores.test.mjs checks these.
import zlib from 'node:zlib';

// the add-on id on addons.mozilla.org: never change it once the first version is listed (it ties every update to the listing)
export const FIREFOX_ID = 'wallet@oys.bio';
// MV3 with content scripts in the page's own world ("world": "MAIN") needs Firefox 128; the data_collection_permissions key
// below is read from Firefox 140 (desktop) and 142 (Android) on, so those are the minimums (AMO warned on 0.10.8)
export const FIREFOX_MIN = '140.0';
export const FIREFOX_ANDROID_MIN = '142.0';
// What the wallet sends off the computer, in the terms of addons.mozilla.org (data_collection_permissions). No telemetry,
// no analytics. Required for the wallet to work at all: the user's public address and signed transactions go to the RPC of
// the network in use and to the explorer (financial and payment information), and Chat messages the user writes go to
// the chain, private ones locked on the computer first (personal communications). The same as the Chrome Web Store
// privacy answers in STORE.md.
export const FIREFOX_DATA = { required: ['financialAndPaymentInfo', 'personalCommunications'] };

/** The Firefox manifest made from the Chrome one. Throws when the input is not the manifest this was written for. */
export function firefoxManifest(chrome) {
  if (!chrome || chrome.manifest_version !== 3) throw new Error('Expected a Manifest V3 manifest.');
  if (!chrome.background || chrome.background.service_worker !== 'background.js') throw new Error('Expected background.service_worker = background.js.');
  const m = structuredClone(chrome);
  // Firefox runs the background as an event page (scripts), not a service worker; the bundle is the same ES module
  m.background = { scripts: ['background.js'], type: 'module' };
  // no side panel in Firefox (it has a sidebar with another API): the popup hides "Open in side panel" when chrome.sidePanel is missing
  delete m.side_panel;
  m.permissions = (m.permissions || []).filter((p) => p !== 'sidePanel');
  delete m.minimum_chrome_version;
  m.browser_specific_settings = {
    gecko: { id: FIREFOX_ID, strict_min_version: FIREFOX_MIN, data_collection_permissions: structuredClone(FIREFOX_DATA) },
    gecko_android: { strict_min_version: FIREFOX_ANDROID_MIN },
  };
  return m;
}

/**
 * A ZIP of [{ name, data }] with forward-slash names, deflate and fixed timestamps (the same bytes every time: a store
 * package and a reviewer's own build compare equal). Some unzip tools turn backslash names into odd file names.
 */
export function zip(entries) {
  const DOS_TIME = 0;
  const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const locals = [];
  const central = [];
  let offset = 0;
  for (const { name, data } of entries) {
    if (name.includes('\\') || name.startsWith('/') || name.split('/').includes('..')) throw new Error(`Bad name in the ZIP: ${name}`);
    const crc = zlib.crc32(data) >>> 0;
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(DOS_TIME, 10);
    lh.writeUInt16LE(DOS_DATE, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(0x0314, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt16LE(DOS_TIME, 12);
    ch.writeUInt16LE(DOS_DATE, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30);
    ch.writeUInt16LE(0, 32);
    ch.writeUInt16LE(0, 34);
    ch.writeUInt16LE(0, 36);
    ch.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, end]);
}

// The source package for the Firefox review: what is needed to rebuild the package, nothing else. Paths relative to wallet/.
export const SOURCE_TOP = ['package.json', 'package-lock.json', 'build.mjs', 'build-private.mjs', 'pack.mjs', 'private-app.sha256', 'tools/stores.mjs'];
export const SOURCE_DIRS = ['src'];
/** Whether a file may go into the source package: never keys, secrets, env files, test seeds, node_modules or builds. */
export function sourceAllowed(rel) {
  const p = rel.split('\\').join('/');
  const parts = p.split('/');
  if (parts.some((x) => ['node_modules', 'dist', 'release', 'keys', '.git', 'test'].includes(x))) return false;
  const base = parts[parts.length - 1].toLowerCase();
  if (base.startsWith('.env') || /\.(key|pem|p12|pfx)$/.test(base) || /^key-/.test(base)) return false;
  if (/secret|token|seed|mnemonic|wallet-osybio|credential/.test(base)) return false;
  return true;
}

export function sourceReadme(version) {
  return `OysBio Wallet ${version}: source code for the Firefox review (addons.mozilla.org)

The package is built with esbuild (bundled and minified) from the files in src/. To make the same package:

Requirements
- Node.js 22.13 or later (built with Node.js 22), npm 10 or later
- Any operating system (Linux, macOS or Windows); no other tools

Steps
  npm ci                     # the exact versions of package-lock.json
  npm run build:store        # writes dist/
  node pack.mjs firefox      # writes release/oysbio-wallet-${version}-firefox.zip

dist/ is then the content of the Firefox package, except manifest.json, which pack.mjs makes from src/manifest.json with
tools/stores.mjs (firefoxManifest: background scripts instead of a service worker, no side panel, the gecko settings).
The ZIP is written with fixed timestamps, so the same sources give the same bytes.

What is in the package
- background.js, popup.js, content.js, inpage.js: bundles of src/ (src/background.js, src/popup.js, src/content.js,
  src/inpage.js and src/core/)
- private.js, private.css, private-worker.js, app.html, private.html: the Private and Chat pages, built from
  src/private/ by build-private.mjs (Vue single-file components compiled at build time; nothing is compiled in the browser)
- circuits/*.wasm: the WebAssembly programs of the private page, copied from src/private/circuits/ (their SHA-256 are in
  src/private/circuits.json, bundled into private.js)
- icons/, fonts/, media/, popup.html, popup.css: copied from src/

No remote code is loaded: the proving keys the private page downloads are data, checked against a SHA-256 in the package.
`;
}
