// The files of the iPhone app from wallet/dist, for Xcode:
//   cd wallet && npm run build:store && node ios/build-www.mjs     -> ios/out/www (the wallet's pages), ios/out/scripts (for sites), ios/out/version.xcconfig
//   node ios/build-www.mjs --check <OysBioWallet.app>              the scripts in a built app are the files of wallet/dist, byte for byte
// The same steps as android/build-apk.mjs: nothing of wallet/dist is changed on its way, only the HTML files get lines more. shim.js, core.html,
// core-ready.js and android.css are the files of android/web.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WALLET = path.join(HERE, '..'), DIST = path.join(WALLET, 'dist'), PHONE = path.join(WALLET, 'android', 'web'), OUT = path.join(HERE, 'out'), WWW = path.join(OUT, 'www');
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const names = (dir) => walk(dir).map((f) => path.relative(dir, f).split(path.sep).join('/')).sort();
const NOT = ['manifest.json', 'content.js', 'inpage.js', 'private.html'], CHANGED = ['popup.html', 'app.html']; // not pages of the app; get lines more

const at = process.argv.indexOf('--check');
if (at > 0) {
  const app = process.argv[at + 1], www = path.join(app, 'www'), same = names(DIST).filter((f) => !NOT.includes(f) && !CHANGED.includes(f));
  for (const f of same) if (sha(path.join(www, f)) !== sha(path.join(DIST, f))) throw new Error(`${f} in the app is not the file of wallet/dist`);
  for (const f of names(WWW)) if (sha(path.join(www, f)) !== sha(path.join(WWW, f))) throw new Error(`${f} in the app is not the file of ios/out/www`);
  if (names(www).length !== names(WWW).length) throw new Error('the app holds other files');
  const scripts = ['page.js', 'site.js'].map((f) => fs.readFileSync(path.join(app, 'scripts', f), 'utf8'));
  for (const [i, f] of ['inpage.js', 'content.js'].entries()) if (!scripts[i].includes(fs.readFileSync(path.join(DIST, f), 'utf8').trim())) throw new Error(`${f} is not whole in the app`);
  console.log(`${same.length + 2} files of the wallet are in the app unchanged`);
  process.exit(0);
}

const manifest = JSON.parse(fs.readFileSync(path.join(WALLET, 'src', 'manifest.json'), 'utf8')), version = manifest.version;
const built = JSON.parse(fs.readFileSync(path.join(WALLET, '.build.json'), 'utf8'));
if (!built.store || built.version !== version) throw new Error(`wallet/dist is ${built.version}${built.store ? '' : ' (not the store build)'}, the source is ${version}: run "npm run build:store" in wallet/ first`);
fs.rmSync(WWW, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'scripts'), { recursive: true });
fs.cpSync(DIST, WWW, { recursive: true });
for (const f of NOT) fs.rmSync(path.join(WWW, f));
for (const f of ['shim.js', 'core-ready.js']) fs.copyFileSync(path.join(PHONE, f), path.join(WWW, f));
for (const f of ['bridge.js', 'ios.js', 'worker.js']) fs.copyFileSync(path.join(HERE, 'web', f), path.join(WWW, f));
fs.writeFileSync(path.join(WWW, 'phone.css'), fs.readFileSync(path.join(PHONE, 'android.css'), 'utf8') + fs.readFileSync(path.join(HERE, 'web', 'ios.css'), 'utf8'));
fs.writeFileSync(path.join(WWW, 'manifest.js'), `window.OYS_MANIFEST = ${JSON.stringify({ manifest_version: 3, name: manifest.name, short_name: manifest.short_name, version })};\n`);
const SHIM = '<script src="shim.js"></script>', change = (html, name, from, to) => { if (html.split(from).length !== 2) throw new Error(`${name} has another form than this script knows: ${from}`); return html.replace(from, () => to); };
fs.writeFileSync(path.join(WWW, 'core.html'), change(fs.readFileSync(path.join(PHONE, 'core.html'), 'utf8'), 'core.html', SHIM, `<script src="bridge.js"></script>\n  ${SHIM}`));
for (const f of CHANGED) {
  let html = fs.readFileSync(path.join(WWW, f), 'utf8');
  if (html.split('<script type="module"').length !== 2) throw new Error(`${f} has another form than this script knows`);
  // maximum-scale: WebKit enlarges a page when a field with small text is touched, and leaves it so
  html = change(html, f, 'content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, maximum-scale=1"');
  fs.writeFileSync(path.join(WWW, f), change(html, f, '</head>', `  <link rel="stylesheet" href="phone.css">\n  <script src="bridge.js"></script>\n  ${SHIM}\n  <script src="ios.js"></script>\n</head>`));
}
for (const [f, mark, from] of [['page.js', '/*INPAGE*/', 'inpage.js'], ['site.js', '/*CONTENT*/', 'content.js']])
  fs.writeFileSync(path.join(OUT, 'scripts', f), change(fs.readFileSync(path.join(HERE, 'web', f), 'utf8'), f, mark, `${fs.readFileSync(path.join(DIST, from), 'utf8').trim()}\n;`));
const [major, minor, patch] = version.split('.').map(Number), code = major * 1_000_000 + minor * 1_000 + patch; // 0.10.27 -> 10027, as on Android
fs.writeFileSync(path.join(OUT, 'version.xcconfig'), `MARKETING_VERSION = ${version}\nCURRENT_PROJECT_VERSION = ${code}\n`);
console.log(`ios/out/www: ${walk(WWW).length} files, wallet ${version} (${code})`);
