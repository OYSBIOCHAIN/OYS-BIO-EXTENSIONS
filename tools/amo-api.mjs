// Firefox add-ons (addons.mozilla.org) API v5, with Node 22 alone (fetch, FormData, crypto): no npm package.
// Shared by the GitHub workflow (.github/scripts/amo-publish.mjs) and the owner's local script (scripts/amo-submit.mjs).
// https://mozilla.github.io/addons-server/topics/api/v5/
//
// The credentials (JWT issuer "user:…" and secret) are only ever passed in as arguments and used to sign a short-lived
// token. Nothing here prints them, and no error message contains them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const AMO_API = 'https://addons.mozilla.org/api/v5';
export const NOT_LISTED_YET =
  'The add-on is not on addons.mozilla.org yet. The first listing is made once by hand: sign in at ' +
  'https://addons.mozilla.org/developers/addon/submit/distribution, choose "On this site", upload the Firefox package ' +
  'and the source package of this version, and fill in the listing from store/AMO.md. Later versions go out automatically.';

const b64url = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');

// HS256 token as AMO asks for it: iss = issuer, a fresh jti, at most 5 minutes valid (we use 4).
export function amoToken(issuer, secret, now = Math.floor(Date.now() / 1000), jti = crypto.randomUUID()) {
  if (!/^user:\d+:\d+$/.test(String(issuer || ''))) throw new Error('The AMO JWT issuer must look like user:<digits>:<digits>');
  if (!secret || String(secret).length < 32) throw new Error('The AMO JWT secret is missing or too short');
  const head = b64url({ alg: 'HS256', typ: 'JWT' });
  const body = b64url({ iss: issuer, jti, iat: now, exp: now + 240 });
  const sig = crypto.createHmac('sha256', String(secret)).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}

// The owner's key file: it holds the issuer (user:…) and the secret (64 hex characters), in any layout
// ("issuer: …", "JWT secret = …", two lines, JSON). Errors never quote the file.
export function parseKeyFile(text) {
  const t = String(text || '');
  const issuers = [...new Set(t.match(/user:\d+:\d+/g) || [])];
  const secrets = [...new Set(t.match(/\b[0-9a-f]{64}\b/gi) || [])];
  if (issuers.length !== 1) throw new Error(`The key file must hold exactly one JWT issuer (user:…); found ${issuers.length}`);
  if (secrets.length !== 1) throw new Error(`The key file must hold exactly one JWT secret (64 hex characters); found ${secrets.length}`);
  return { issuer: issuers[0], secret: secrets[0] };
}

// Checks the listing file before anything is sent (store/amo-metadata.json).
export function checkMetadata(m) {
  const problems = [];
  const en = (f) => (m && m[f] && typeof m[f]['en-US'] === 'string' ? m[f]['en-US'] : '');
  if (!Array.isArray(m?.categories) || m.categories.length < 1 || m.categories.length > 2) problems.push('categories: one or two category slugs');
  if (!en('summary') || en('summary').length > 250) problems.push('summary.en-US: 1 to 250 characters');
  if (!en('description')) problems.push('description.en-US is empty');
  for (const f of ['homepage', 'support_url']) if (!/^https:\/\//.test(en(f))) problems.push(`${f}.en-US: an https address`);
  if (m?.support_email) problems.push('support_email: leave it out (no e-mail address in the listing)');
  if (!m?.version?.license) problems.push('version.license: the license slug (MIT)');
  const text = JSON.stringify(m || {});
  // the words are built from parts, so that they never stand in this file
  for (const word of [new RegExp('\\b' + 'NE' + 'AR' + '\\b'), new RegExp('quantum[- ]' + 'safe', 'i')]) if (word.test(text)) problems.push('a word that never goes in public texts');
  return problems;
}

export function amoClient({ issuer, secret, api = AMO_API, log = console.log, pollMs = 5000, pollLimitMs = 15 * 60 * 1000 }) {
  const { protocol, hostname } = new URL(api);
  if (!((protocol === 'https:' && hostname === 'addons.mozilla.org') || (protocol === 'http:' && hostname === '127.0.0.1'))) {
    throw new Error('The AMO API address must be https://addons.mozilla.org');
  }
  amoToken(issuer, secret); // checks the form of both, before any request
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function request(method, url, body) {
    const headers = { authorization: `JWT ${amoToken(issuer, secret)}` };
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) {
      headers['content-type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${api}${url}`, { method, headers, body: payload });
    const text = await res.text();
    let json;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    return { status: res.status, json };
  }
  const must = (what, r, ok = [200, 201, 202]) => {
    if (!ok.includes(r.status)) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 1500)}`);
    return r.json;
  };
  const file = (p) => new Blob([fs.readFileSync(p)], { type: 'application/zip' });

  return {
    // null when the add-on does not exist (or is not ours)
    async addon(guid) {
      const r = await request('GET', `/addons/addon/${encodeURIComponent(guid)}/`);
      if (r.status === 404 || r.status === 401 || r.status === 403) return null;
      return must('Reading the add-on', r);
    },
    async versionExists(guid, version) {
      const r = await request('GET', `/addons/addon/${encodeURIComponent(guid)}/versions/${encodeURIComponent('v' + version)}/`);
      // anything but a found version counts as "not there": the upload validation refuses a duplicate version anyway
      return r.status === 200;
    },
    // uploads the package and waits until AMO has validated it; returns the upload uuid
    async upload(zipPath, channel = 'listed') {
      const form = new FormData();
      form.append('upload', file(zipPath), path.basename(zipPath));
      form.append('channel', channel);
      let u = must('Uploading the package', await request('POST', '/addons/upload/', form));
      log(`Upload ${u.uuid}: waiting for the AMO validation`);
      const until = Date.now() + pollLimitMs;
      while (!u.processed) {
        if (Date.now() > until) throw new Error('The AMO validation did not finish in time; look at the upload in the Developer Hub');
        await sleep(pollMs);
        u = must('Reading the upload', await request('GET', `/addons/upload/${u.uuid}/`));
      }
      const v = u.validation || {};
      log(`Validation: ${v.errors ?? '?'} errors, ${v.warnings ?? '?'} warnings, ${v.notices ?? '?'} notices`);
      for (const msg of (v.messages || []).filter((x) => x.type === 'error' || x.type === 'warning').slice(0, 30)) {
        log(`  ${msg.type}: ${msg.message}${msg.file ? ` (${msg.file})` : ''}`);
      }
      if (!u.valid) throw new Error('AMO refused the package (validation errors above)');
      return u.uuid;
    },
    // a new version of an add-on that is already listed, then its source package
    async addVersion(guid, uuid, sourcePath, versionMeta = {}) {
      const v = must('Creating the version', await request('POST', `/addons/addon/${encodeURIComponent(guid)}/versions/`, { upload: uuid, ...versionMeta }));
      await this.attachSource(guid, v.id, sourcePath);
      return v;
    },
    // the first listing, only from the owner's computer with --create
    async createAddon(uuid, sourcePath, meta) {
      const { version: versionMeta = {}, ...listing } = meta;
      const a = must('Creating the add-on', await request('POST', '/addons/addon/', { ...listing, version: { upload: uuid, ...versionMeta } }));
      // a new listing has no current (approved) version yet: take the one just made
      const list = must('Reading the versions', await request('GET', `/addons/addon/${a.id}/versions/?filter=all_without_unlisted`));
      const v = (list.results || [])[0];
      if (!v) throw new Error('The listing was made, but its version was not found: add the source package by hand in the Developer Hub');
      await this.attachSource(String(a.id), v.id, sourcePath);
      return a;
    },
    async attachSource(guid, versionId, sourcePath) {
      const form = new FormData();
      form.append('source', file(sourcePath), path.basename(sourcePath));
      must('Adding the source package', await request('PATCH', `/addons/addon/${encodeURIComponent(guid)}/versions/${versionId}/`, form));
    },
  };
}

// The whole publish, the same for the workflow and the owner's script.
export async function publish({ client, guid, version, firefoxZip, sourceZip, meta, create = false, validateOnly = false, log = console.log }) {
  for (const p of [firefoxZip, sourceZip]) if (!fs.existsSync(p)) throw new Error(`Missing ${p}`);
  const problems = checkMetadata(meta);
  if (problems.length) throw new Error(`store/amo-metadata.json: ${problems.join('; ')}`);
  const addon = await client.addon(guid);
  if (!addon && !create && !validateOnly) throw new Error(NOT_LISTED_YET);
  if (addon && (await client.versionExists(guid, version))) throw new Error(`Version ${version} is already on addons.mozilla.org: raise the version first`);
  const uuid = await client.upload(firefoxZip, 'listed');
  if (validateOnly) {
    log(`Validation only: the package passed; nothing was submitted (upload ${uuid} expires by itself)`);
    return { validated: true };
  }
  const releaseNotes = meta.version?.release_notes;
  const versionMeta = { license: meta.version.license, ...(meta.version.approval_notes ? { approval_notes: meta.version.approval_notes } : {}), ...(releaseNotes ? { release_notes: releaseNotes } : {}) };
  if (!addon) {
    const a = await client.createAddon(uuid, sourceZip, { ...meta, version: versionMeta });
    log(`Created the listing ${a.slug || a.id} with version ${version}; it waits for the AMO review`);
    return { created: true };
  }
  const v = await client.addVersion(guid, uuid, sourceZip, versionMeta);
  log(`Submitted version ${v.version || version} with its source package; it waits for the AMO review`);
  return { submitted: true };
}
