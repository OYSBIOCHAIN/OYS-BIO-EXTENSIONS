import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { firefoxManifest, zip, SOURCE_TOP, SOURCE_DIRS, sourceAllowed, sourceReadme } from './tools/stores.mjs';

// node pack.mjs store            Chrome Web Store package
// node pack.mjs firefox          the Firefox (addons.mozilla.org) package: the store build with the Firefox manifest
// node pack.mjs firefox-source   the source package Firefox reviewers ask for (the package is built)
// node pack.mjs stores           store + firefox + firefox-source
// node pack.mjs site             a ZIP for our own testing only (normal build)
// All but "site" and "firefox-source" need the store build first (npm run build:store).
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(HERE, 'dist');
const REL = path.join(HERE, 'release');
const version = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;
const KINDS = ['store', 'firefox', 'firefox-source', 'site'];
const arg = process.argv[2];
const kinds = arg === 'stores' ? ['store', 'firefox', 'firefox-source'] : KINDS.includes(arg) ? [arg] : null;
if (!kinds) {
  console.error('Usage: node pack.mjs store|firefox|firefox-source|stores|site   (build first: npm run build:store, or npm run build for site)');
  process.exit(2);
}
const OUT = {
  store: `oysbio-wallet-${version}-store.zip`,
  firefox: `oysbio-wallet-${version}-firefox.zip`,
  'firefox-source': `oysbio-wallet-${version}-firefox-source.zip`,
  // since 4 Dec 2026 the wallet is offered through the stores alone, so this package never goes to the website
  site: `oysbio-wallet-${version}.zip`,
};

const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');
const walk = (root, dir = root, out = []) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(root, p, out);
    else out.push(rel(root, p));
  }
  return out;
};
const checkBuild = (wantStore) => {
  const manifest = JSON.parse(fs.readFileSync(path.join(DIST, 'manifest.json'), 'utf8'));
  if (manifest.version !== version) throw new Error(`dist is version ${manifest.version}, package.json says ${version}: build again`);
  const built = JSON.parse(fs.readFileSync(path.join(HERE, '.build.json'), 'utf8'));
  if (built.version !== version) throw new Error(`the last build was version ${built.version}: build again`);
  if (wantStore && !built.store) throw new Error('dist is the normal build: run npm run build:store first');
  if (!wantStore && built.store) throw new Error('dist is the store build: run npm run build first');
  return manifest;
};
const distEntries = () => walk(DIST).map((name) => ({ name, data: fs.readFileSync(path.join(DIST, name)) }));
const write = (kind, entries) => {
  const z = zip(entries);
  const out = path.join(REL, OUT[kind]);
  fs.mkdirSync(REL, { recursive: true });
  fs.writeFileSync(out, z);
  console.log(`${rel(path.join(HERE, '..'), out)}: ${entries.length} files, ${(z.length / 1024).toFixed(0)} KB, sha256 ${crypto.createHash('sha256').update(z).digest('hex')}`);
};

for (const kind of kinds) {
  if (kind === 'site') {
    checkBuild(false);
    write(kind, distEntries());
  } else if (kind === 'store') {
    checkBuild(true);
    write(kind, distEntries());
  } else if (kind === 'firefox') {
    const manifest = checkBuild(true);
    const ff = Buffer.from(JSON.stringify(firefoxManifest(manifest), null, 2) + '\n');
    write(kind, distEntries().map((e) => (e.name === 'manifest.json' ? { name: e.name, data: ff } : e)));
  } else if (kind === 'firefox-source') {
    const names = [...SOURCE_TOP, ...SOURCE_DIRS.flatMap((d) => walk(path.join(HERE, d)).map((f) => `${d}/${f}`))];
    const refused = names.filter((n) => !sourceAllowed(n));
    if (refused.length) throw new Error(`Not for the source package: ${refused.join(', ')}`);
    const entries = names.map((name) => ({ name, data: fs.readFileSync(path.join(HERE, name)) }));
    entries.unshift({ name: 'README-BUILD.txt', data: Buffer.from(sourceReadme(version)) });
    write(kind, entries);
  }
}
