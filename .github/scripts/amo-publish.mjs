// Submits the Firefox package and its source package to addons.mozilla.org as a new listed version (AMO API v5).
// Used by .github/workflows/publish-firefox-amo.yml; the code is shared with the owner's scripts/amo-submit.mjs
// (tools/amo-api.mjs).
//
//   node .github/scripts/amo-publish.mjs <firefox.zip> <firefox-source.zip> <version>
//
// Environment:
//   AMO_JWT_ISSUER, AMO_JWT_SECRET   the API key of the AMO account (Developer Hub, Manage API Keys); repository secrets
//   MODE                             submit (default): new listed version, reviewed by AMO
//                                    validate: upload for validation only, submit nothing
//
// No dependencies: only Node 22. The secret and the tokens are never printed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { amoClient, publish } from '../../tools/amo-api.mjs';
import { FIREFOX_ID } from '../../tools/stores.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const fail = (msg) => {
  console.log(`::error::${String(msg).replace(/\r?\n/g, ' ')}`);
  process.exit(1);
};
const summary = (line) => {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
};

const [firefoxZip, sourceZip, version] = process.argv.slice(2);
if (!firefoxZip || !sourceZip || !version) fail('Usage: node amo-publish.mjs <firefox.zip> <firefox-source.zip> <version>');
if (!/^\d+(\.\d+){0,3}$/.test(version)) fail(`"${version}" is not an extension version`);
const mode = (process.env.MODE || 'submit').trim();
if (!['submit', 'validate'].includes(mode)) fail(`MODE must be submit or validate, not "${mode}"`);
const issuer = (process.env.AMO_JWT_ISSUER || '').trim();
const secret = (process.env.AMO_JWT_SECRET || '').trim();
if (!issuer || !secret) fail('The repository secrets AMO_JWT_ISSUER and AMO_JWT_SECRET are missing');

let meta;
try {
  meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'store', 'amo-metadata.json'), 'utf8'));
} catch (e) {
  fail(`store/amo-metadata.json cannot be read: ${e.message}`);
}

try {
  const client = amoClient({ issuer, secret, pollMs: Number(process.env.AMO_POLL_MS || 5000) });
  if (mode === 'submit' && (await client.addon(FIREFOX_ID)) && (await client.versionExists(FIREFOX_ID, version))) {
    summary(`Firefox ${version}: already on addons.mozilla.org (sent by hand or by an earlier run); nothing to do.`);
    process.exit(0);
  }
  const r = await publish({ client, guid: FIREFOX_ID, version, firefoxZip, sourceZip, meta, validateOnly: mode === 'validate' });
  summary(r.validated ? `Firefox ${version}: package validated by AMO, nothing submitted.` : `Firefox ${version}: submitted to addons.mozilla.org with its source package; waits for the AMO review.`);
} catch (e) {
  fail(e.message);
}
