// Builds the Android app from wallet/dist, without Gradle: aapt2, javac, d8, zipalign, apksigner.
//   cd wallet && npm run build:store && node android/build-apk.mjs            -> android/out/oysbio-wallet-<version>-unsigned.apk (aligned)
//   node android/build-apk.mjs --www                                          only the files of the app (android/out/assets), for the tests
//   node android/build-apk.mjs --sign <keystore> <alias> <password file>      signs as well (v2 + v3); the password file holds one line
//   ... --device-test                                                        a variant for test/device.mjs alone: debuggable, and pictures of the screen allowed
// The Android SDK: ANDROID_HOME, else %LOCALAPPDATA%\Android\Sdk. The JDK: JAVA_HOME, else java on the PATH.
// Nothing of wallet/dist is changed on its way: the scripts are copied byte for byte (checked at the end), and the HTML files get two lines more.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), WALLET = path.join(HERE, '..'), DIST = path.join(WALLET, 'dist'), OUT = path.join(HERE, 'out');
const TOOLS = '36.1.0', PLATFORM = 'android-36', MIN = 29, TARGET = 36;
const MAVEN = 'https://dl.google.com/dl/android/maven2';
// what the app takes from Google's Maven: androidx.webkit alone. The classes it names besides are annotations, and one (androidx.core.util.Pair)
// that only its WebViewAssetLoader uses, which this app does not.
const LIBRARIES = [{ path: 'androidx/webkit/webkit/1.14.0/webkit-1.14.0.aar', sha256: '265604786ea1c9679e3f860f7f13072375c141f46db9092ed8ef5ecd599a516d' }];

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const args = process.argv.slice(2), onlyWww = args.includes('--www'), sign = args.indexOf('--sign'), deviceTest = args.includes('--device-test');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const fresh = (dir) => { fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true }); return dir; };

// ---- the files of the app ----
const manifest = JSON.parse(fs.readFileSync(path.join(WALLET, 'src', 'manifest.json'), 'utf8')), version = manifest.version;
const built = JSON.parse(fs.readFileSync(path.join(WALLET, '.build.json'), 'utf8'));
if (!built.store || built.version !== version) throw new Error(`wallet/dist is ${built.version}${built.store ? '' : ' (not the store build)'}, the source is ${version}: run "npm run build:store" in wallet/ first`);
fs.mkdirSync(OUT, { recursive: true });
const ASSETS = fresh(path.join(OUT, 'assets')), WWW = path.join(ASSETS, 'www');
fs.cpSync(DIST, WWW, { recursive: true });
for (const f of ['manifest.json', 'content.js', 'inpage.js', 'private.html']) fs.rmSync(path.join(WWW, f)); // not pages of the app
for (const f of ['shim.js', 'android.css', 'core.html', 'core-ready.js']) fs.copyFileSync(path.join(HERE, 'web', f), path.join(WWW, f));
fs.writeFileSync(path.join(WWW, 'manifest.js'), `window.OYS_MANIFEST = ${JSON.stringify({ manifest_version: 3, name: manifest.name, short_name: manifest.short_name, version })};\n`);
for (const f of ['popup.html', 'app.html']) {
  const html = fs.readFileSync(path.join(WWW, f), 'utf8'), one = (s) => html.split(s).length === 2;
  if (!one('</head>') || !one('<script type="module"')) throw new Error(`${f} has another form than this script knows`);
  fs.writeFileSync(path.join(WWW, f), html.replace('</head>', () => '  <link rel="stylesheet" href="android.css">\n  <script src="shim.js"></script>\n</head>'));
}
const put = { '/*CONTENT*/': 'content.js', '/*INPAGE*/': 'inpage.js' };
let page = fs.readFileSync(path.join(HERE, 'web', 'page.js'), 'utf8');
for (const [mark, f] of Object.entries(put)) {
  if (page.split(mark).length !== 2) throw new Error(`web/page.js: ${mark}`);
  page = page.replace(mark, () => `${fs.readFileSync(path.join(DIST, f), 'utf8').trim()}\n;`);
}
fs.writeFileSync(path.join(ASSETS, 'page.js'), page);
console.log(`assets: ${walk(ASSETS).length} files, wallet ${version}`);
if (onlyWww) process.exit(0);

// ---- the tools ----
const SDK = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk'), BT = path.join(SDK, 'build-tools', TOOLS), JAR = path.join(SDK, 'platforms', PLATFORM, 'android.jar');
const exe = process.platform === 'win32' ? '.exe' : '', jdk = (n) => (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', n + exe) : n);
const run = (file, a) => execFileSync(file, a, { stdio: ['ignore', 'inherit', 'inherit'], cwd: OUT });
const java = (jar, main, a) => run(jdk('java'), ['-Xmx768m', '-cp', path.join(BT, 'lib', jar), main, ...a]);
for (const f of [path.join(BT, `aapt2${exe}`), JAR]) if (!fs.existsSync(f)) throw new Error(`not found: ${f} (Android SDK build-tools ${TOOLS} and ${PLATFORM})`);

// ---- the library ----
const LIB = path.join(OUT, 'lib'), jars = [];
fs.mkdirSync(LIB, { recursive: true });
for (const l of LIBRARIES) {
  const aar = path.join(LIB, path.basename(l.path));
  if (!fs.existsSync(aar)) {
    const r = await fetch(`${MAVEN}/${l.path}`);
    if (!r.ok) throw new Error(`${l.path}: ${r.status}`);
    fs.writeFileSync(aar, Buffer.from(await r.arrayBuffer()));
  }
  const got = sha(fs.readFileSync(aar));
  if (got !== l.sha256) { fs.rmSync(aar); throw new Error(`${l.path} has the SHA-256 ${got}, not the one written here`); }
  const dir = fresh(path.join(LIB, path.basename(l.path, '.aar')));
  execFileSync(jdk('jar'), ['xf', aar, 'classes.jar'], { cwd: dir });
  jars.push(path.join(dir, 'classes.jar'));
}

// ---- resources, classes, the package ----
const WORK = fresh(path.join(OUT, 'work')), GEN = path.join(WORK, 'gen'), CLS = path.join(WORK, 'classes'), DEX = path.join(WORK, 'dex');
for (const d of [GEN, CLS, DEX]) fs.mkdirSync(d);
let SRC = path.join(HERE, 'java'), MANIFEST = path.join(HERE, 'AndroidManifest.xml');
if (deviceTest) { // never for people: a debuggable app opens its memory to whoever holds the phone
  const change = (file, from, to, times) => {
    const text = fs.readFileSync(file, 'utf8');
    if (text.split(from).length !== times + 1) throw new Error(`${path.basename(file)} has another form than --device-test knows`);
    fs.writeFileSync(file, text.replaceAll(from, () => to));
  };
  fs.cpSync(SRC, path.join(WORK, 'java'), { recursive: true });
  fs.copyFileSync(MANIFEST, path.join(WORK, 'AndroidManifest.xml'));
  SRC = path.join(WORK, 'java'); MANIFEST = path.join(WORK, 'AndroidManifest.xml');
  change(path.join(SRC, 'bio', 'oys', 'wallet', 'MainActivity.java'), 'addFlags(WindowManager.LayoutParams.FLAG_SECURE)', 'clearFlags(WindowManager.LayoutParams.FLAG_SECURE)', 2);
  change(MANIFEST, 'android:allowBackup="false"', 'android:debuggable="true" android:allowBackup="false"', 1);
}
const aapt2 = path.join(BT, `aapt2${exe}`), [major, minor, patch] = version.split('.').map(Number);
const code = major * 1_000_000 + minor * 1_000 + patch; // 0.10.27 -> 10027
run(aapt2, ['compile', '--dir', path.join(HERE, 'res'), '-o', path.join(WORK, 'res.zip')]);
run(aapt2, ['link', '-o', path.join(WORK, 'base.apk'), '-I', JAR, '--manifest', MANIFEST, '--java', GEN, '--min-sdk-version', String(MIN), '--target-sdk-version', String(TARGET),
  '--version-code', String(code), '--version-name', version, path.join(WORK, 'res.zip')]);
const list = [...walk(SRC), ...walk(GEN)].filter((f) => f.endsWith('.java'));
run(jdk('javac'), ['-J-Xmx512m', '--release', '11', '-encoding', 'UTF-8', '-Xlint:-options', '-proc:none', '-classpath', [JAR, ...jars].join(path.delimiter), '-d', CLS, ...list]);
java('d8.jar', 'com.android.tools.r8.D8', ['--release', '--min-api', String(MIN), '--lib', JAR, '--output', DEX, ...walk(CLS), ...jars]);
// the files of the app go in with jar: aapt2 on Windows writes their names with a backslash, which Android does not find. One date for all of
// them, so the same sources give the same package.
const names = (dir) => walk(dir).map((f) => path.relative(OUT, f).split(path.sep).join('/')).sort(), then = new Date(1981, 0, 1);
for (const f of [...walk(ASSETS), ...walk(DEX)]) fs.utimesSync(f, then, then);
execFileSync(jdk('jar'), ['ufM', path.join(WORK, 'base.apk'), ...names(ASSETS)], { cwd: OUT, stdio: 'inherit' });
execFileSync(jdk('jar'), ['ufM0', path.join(WORK, 'base.apk'), ...fs.readdirSync(DEX).sort()], { cwd: DEX, stdio: 'inherit' });
const NAME = `oysbio-wallet-${version}${deviceTest ? '-device-test' : ''}`, unsigned = path.join(OUT, `${NAME}-unsigned.apk`);
run(path.join(BT, `zipalign${exe}`), ['-f', '-P', '16', '4', path.join(WORK, 'base.apk'), unsigned]);
let apk = unsigned;
if (sign >= 0) {
  const [ks, alias, pass] = args.slice(sign + 1);
  if (!ks || !alias || !pass) throw new Error('--sign <keystore> <alias> <password file>');
  apk = path.join(OUT, `${NAME}.apk`);
  const s = ['sign', '--ks', path.resolve(ks), '--ks-key-alias', alias, '--ks-pass', `file:${path.resolve(pass)}`, '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true', '--out', apk, unsigned];
  java('apksigner.jar', 'com.android.apksigner.ApkSignerTool', s);
  java('apksigner.jar', 'com.android.apksigner.ApkSignerTool', ['verify', '--verbose', '--print-certs', apk]);
}

// ---- what is in the package is what was built ----
const inside = execFileSync(jdk('jar'), ['tf', apk], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);
for (const f of names(ASSETS)) if (!inside.includes(f)) throw new Error(`${f} is not in the APK`);
if (inside.some((f) => f.includes('\\') || f.startsWith('META-INF/MANIFEST'))) throw new Error('a name in the APK is wrong');
const CHECK = fresh(path.join(OUT, 'check'));
execFileSync(jdk('jar'), ['xf', apk, 'assets'], { cwd: CHECK });
const same = ['background.js', 'popup.js', 'popup.css', 'qr-decode.js', 'private.js', 'private.css', 'private-worker.js', ...fs.readdirSync(path.join(DIST, 'circuits')).map((f) => `circuits/${f}`)];
for (const f of same) if (sha(fs.readFileSync(path.join(CHECK, 'assets', 'www', f))) !== sha(fs.readFileSync(path.join(DIST, f)))) throw new Error(`${f} in the APK is not the file of wallet/dist`);
fs.rmSync(CHECK, { recursive: true, force: true });
fs.rmSync(WORK, { recursive: true, force: true });
console.log(`${apk}\n${(fs.statSync(apk).size / 1048576).toFixed(2)} MB, versionCode ${code}, ${same.length} files of the wallet unchanged\nsha256 ${sha(fs.readFileSync(apk))}`);
