// Uploads the store package to the Chrome Web Store and submits it for review, with the Chrome Web Store API v2 and a
// Google Cloud service account (https://developer.chrome.com/docs/webstore/service-accounts).
//
//   node .github/scripts/cws-publish.mjs <package.zip> <version>
//
// Environment:
//   GCP_SA_KEY        the service account key (JSON); the service account is added to the publisher in the
//                     Developer Dashboard (Settings, Service accounts) and needs no role in Google Cloud
//   CWS_PUBLISHER_ID  the publisher ID (Developer Dashboard, Account); written in the workflow
//   CWS_EXTENSION_ID  the item ID (32 letters a-p)
//   MODE              publish (default): submit; published as soon as it is approved
//                     staged: submit; after approval it waits until it is published by hand in the dashboard
//                     upload: upload the package as a draft only, submit nothing
//
// No dependencies: only Node 22. The key and the access token are never printed.
import fs from 'node:fs';
import crypto from 'node:crypto';

const SCOPE = 'https://www.googleapis.com/auth/chromewebstore';
const API = process.env.CWS_API_BASE || 'https://chromewebstore.googleapis.com';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const POLL_MS = Number(process.env.CWS_POLL_MS || 5000);
const POLL_LIMIT_MS = 10 * 60 * 1000;

const fail = (msg) => {
  console.log(`::error::${msg}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const summary = (line) => {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, line + '\n');
};
// only Google's hosts, or a local test server
const allowed = (u) => {
  const { protocol, hostname } = new URL(u);
  return (protocol === 'https:' && hostname.endsWith('.googleapis.com')) || (protocol === 'http:' && hostname === '127.0.0.1');
};

const [zipPath, version] = process.argv.slice(2);
if (!zipPath || !version) fail('Usage: node cws-publish.mjs <package.zip> <version>');
if (!/^\d+(\.\d+){0,3}$/.test(version)) fail(`"${version}" is not an extension version`);
const mode = (process.env.MODE || 'publish').trim();
if (!['publish', 'staged', 'upload'].includes(mode)) fail(`MODE must be publish, staged or upload, not "${mode}"`);
const publisher = (process.env.CWS_PUBLISHER_ID || '').trim();
const item = (process.env.CWS_EXTENSION_ID || '').trim();
if (!publisher) fail('CWS_PUBLISHER_ID is empty: set the publisher ID from the Developer Dashboard (Account) in the workflow.');
if (!/^[\w.-]+$/.test(publisher)) fail('CWS_PUBLISHER_ID has characters a publisher ID does not have');
if (!/^[a-p]{32}$/.test(item)) fail('CWS_EXTENSION_ID must be the 32-letter item ID of the extension');
if (!allowed(API)) fail('CWS_API_BASE must be a googleapis.com address');

let key;
try {
  key = JSON.parse(process.env.GCP_SA_KEY || '');
} catch {
  fail('The secret GCP_SA_KEY is missing or is not the JSON key file of a service account');
}
if (key.type !== 'service_account' || !key.client_email || !key.private_key) fail('GCP_SA_KEY is not a service account key (type, client_email or private_key is missing)');
const tokenUrl = key.token_uri || TOKEN_URL;
if (!allowed(tokenUrl)) fail('The token_uri in GCP_SA_KEY is not a Google address');

const zip = fs.readFileSync(zipPath);
const sha = crypto.createHash('sha256').update(zip).digest('hex');
console.log(`Package ${zipPath}: ${(zip.length / 1024).toFixed(0)} KB, sha256 ${sha}`);

// --- access token: a JWT signed with the service account key, exchanged at Google's token endpoint ---
const b64url = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
async function accessToken() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url({ alg: 'RS256', typ: 'JWT', ...(key.private_key_id ? { kid: key.private_key_id } : {}) });
  const claims = b64url({ iss: key.client_email, scope: SCOPE, aud: tokenUrl, iat: now, exp: now + 3600 });
  let sig;
  try {
    sig = crypto.createSign('RSA-SHA256').update(`${head}.${claims}`).sign(key.private_key).toString('base64url');
  } catch {
    fail('The private key in GCP_SA_KEY cannot be read');
  }
  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claims}.${sig}` }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    fail(`Google refused the service account key (HTTP ${res.status}${body.error ? `: ${body.error}` : ''}${body.error_description ? `, ${body.error_description}` : ''}). Check that the key is current and the service account still exists.`);
  }
  console.log(`::add-mask::${body.access_token}`);
  return body.access_token;
}

const token = await accessToken();
const itemPath = `publishers/${encodeURIComponent(publisher)}/items/${item}`;
async function call(method, url, body, headers = {}) {
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${token}`, ...headers }, body });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  if (!res.ok) {
    const msg = json.error?.message || json.raw || res.statusText;
    const hint = res.status === 401 || res.status === 403
      ? ` The API answers 403 also for an item that does not exist: first check CWS_EXTENSION_ID letter by letter (https://chromewebstore.google.com/detail/${item} must open the extension, not "empty-title"). Then: the service account must be added in the Developer Dashboard (Settings, Service accounts), the publisher ID must be that of this publisher, and the Chrome Web Store API must be enabled in the Google Cloud project.`
      : res.status === 404 ? ' Check CWS_PUBLISHER_ID and CWS_EXTENSION_ID.' : '';
    fail(`${method} ${url.replace(API, '')} failed (HTTP ${res.status}): ${msg}.${hint}`);
  }
  return json;
}
const status = () => call('GET', `${API}/v2/${itemPath}:fetchStatus`);

const cmp = (a, b) => {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
};
const versions = (rev) => (rev?.distributionChannels || []).map((c) => c.crxVersion).filter(Boolean);

// --- before: what the store has now ---
const before = await status();
const live = versions(before.publishedItemRevisionStatus);
const inReview = before.submittedItemRevisionStatus;
console.log(`Store now: published ${live.join(', ') || 'none'} (${before.publishedItemRevisionStatus?.state || 'no state'}); submitted ${versions(inReview).join(', ') || 'none'} (${inReview?.state || 'no submission'})`);
if (before.takenDown) fail('The item is taken down in the Chrome Web Store; resolve that in the Developer Dashboard first');
if (live.some((v) => cmp(v, version) >= 0)) fail(`The store already publishes version ${live.join(', ')}; ${version} must be higher. Raise the version in src/manifest.json and package.json, then tag again.`);
if (inReview?.state === 'PENDING_REVIEW') {
  fail(`Version ${versions(inReview).join(', ') || '(unknown)'} is still in review. Wait for the result, or cancel that submission in the Developer Dashboard, then run this workflow again on tag v${version} (Actions, Publish to Chrome Web Store, Run workflow).`);
}

// --- upload ---
let up = await call('POST', `${API}/upload/v2/${itemPath}:upload`, zip, { 'content-type': 'application/zip' });
let state = up.uploadState;
const until = Date.now() + POLL_LIMIT_MS;
while (state === 'IN_PROGRESS') {
  if (Date.now() > until) fail('The upload is still being processed after 10 minutes; check the item in the Developer Dashboard');
  await sleep(POLL_MS);
  const s = await status();
  state = s.lastAsyncUploadState || 'IN_PROGRESS';
}
if (state !== 'SUCCEEDED') fail(`The upload ended in state ${state || 'unknown'}${up.crxVersion ? ` (version ${up.crxVersion})` : ''}. The Developer Dashboard shows the reason.`);
if (up.crxVersion && up.crxVersion !== version) fail(`The store read version ${up.crxVersion} from the package, the tag says ${version}`);
console.log(`Uploaded version ${up.crxVersion || version}`);
summary(`### Chrome Web Store\n\n| | |\n|---|---|\n| Version | ${version} |\n| Package sha256 | \`${sha}\` |\n| Upload | ${state} |`);

if (mode === 'upload') {
  console.log('MODE=upload: the package is a draft in the Developer Dashboard; nothing was submitted.');
  summary('| Submitted | no (draft only) |');
  process.exit(0);
}

// --- submit for review ---
const pub = await call('POST', `${API}/v2/${itemPath}:publish`, JSON.stringify({ publishType: mode === 'staged' ? 'STAGED_PUBLISH' : 'DEFAULT_PUBLISH' }), { 'content-type': 'application/json' });
const warnings = pub.warningInfo?.warnings || [];
for (const w of warnings) console.log(`::warning::${w.reason || 'warning'}: ${w.description || ''}`);
console.log(`Submitted: state ${pub.state || 'unknown'}${mode === 'staged' ? ' (after approval it waits for a manual publish in the dashboard)' : ' (published when approved)'}`);
summary(`| Submitted | ${pub.state || 'unknown'} (${mode === 'staged' ? 'staged: publish by hand after approval' : 'published when approved'}) |`);
if (pub.state === 'REJECTED' || pub.state === 'CANCELLED') fail(`The submission is ${pub.state}`);
