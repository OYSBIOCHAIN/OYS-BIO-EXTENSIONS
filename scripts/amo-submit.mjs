// The owner's way to submit the Firefox package to addons.mozilla.org from this computer (the GitHub workflow
// publish-firefox-amo.yml does the same from a tag). Same code as the workflow: tools/amo-api.mjs.
//
//   node scripts/amo-submit.mjs                  dry run (default): checks the packages and store/amo-metadata.json,
//                                                does NOT read the key file and sends nothing
//   node scripts/amo-submit.mjs --validate       uploads the package for AMO validation only, submits nothing
//   node scripts/amo-submit.mjs --submit         submits a new listed version + source package (the add-on must be listed)
//   node scripts/amo-submit.mjs --submit --create   the first listing: creates the add-on from store/amo-metadata.json
//   --key <file>   the API key file (default ../keys/mainnet/key-amo, next to the wallet folder)
//
// Build first: npm run build:store && node pack.mjs firefox && node pack.mjs firefox-source
// The key file is read only with --validate or --submit, and its content is never printed.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { amoClient, publish, parseKeyFile, checkMetadata } from '../tools/amo-api.mjs';
import { FIREFOX_ID } from '../tools/stores.mjs';

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const keyAt = args.indexOf('--key');
const keyFile = keyAt >= 0 ? path.resolve(args[keyAt + 1] || '') : path.join(HERE, '..', 'keys', 'mainnet', 'key-amo');
const known = new Set(['--submit', '--validate', '--create', '--key']);
for (const [i, a] of args.entries()) if (a.startsWith('--') && !known.has(a)) throw new Error(`Unknown option ${a}`);
else if (!a.startsWith('--') && args[i - 1] !== '--key') throw new Error(`Unexpected argument ${a}`);

const version = JSON.parse(fs.readFileSync(path.join(HERE, 'package.json'), 'utf8')).version;
const firefoxZip = path.join(HERE, 'release', `oysbio-wallet-${version}-firefox.zip`);
const sourceZip = path.join(HERE, 'release', `oysbio-wallet-${version}-firefox-source.zip`);
const meta = JSON.parse(fs.readFileSync(path.join(HERE, 'store', 'amo-metadata.json'), 'utf8'));

for (const p of [firefoxZip, sourceZip]) {
  if (!fs.existsSync(p)) throw new Error(`Missing ${path.relative(HERE, p)}: build it first (see the top of this file)`);
  const b = fs.readFileSync(p);
  console.log(`${path.relative(HERE, p)}: ${(b.length / 1024).toFixed(0)} KB, sha256 ${crypto.createHash('sha256').update(b).digest('hex')}`);
}
const problems = checkMetadata(meta);
if (problems.length) throw new Error(`store/amo-metadata.json: ${problems.join('; ')}`);
console.log(`Add-on ${FIREFOX_ID}, version ${version}; store/amo-metadata.json is complete.`);

if (!has('--submit') && !has('--validate')) {
  console.log('Dry run: nothing was sent. Add --validate (AMO validation only) or --submit (new listed version).');
  process.exit(0);
}
if (!fs.existsSync(keyFile)) throw new Error('The AMO key file was not found (give it with --key <file>)');
const { issuer, secret } = parseKeyFile(fs.readFileSync(keyFile, 'utf8'));
const client = amoClient({ issuer, secret });
await publish({ client, guid: FIREFOX_ID, version, firefoxZip, sourceZip, meta, create: has('--create'), validateOnly: !has('--submit') });
