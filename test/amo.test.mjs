// Firefox Add-ons submission (0.10.8): the JWT, the key file reader, the listing file, the workflow and the publish flow.
// No network: the publish flow runs against a fake client. No real key is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { amoToken, parseKeyFile, checkMetadata, publish, amoClient, NOT_LISTED_YET } from '../tools/amo-api.mjs';

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ISS = 'user:12345:67';
const SECRET = 'ab'.repeat(32);

test('AMO token: HS256 over header.claims, issuer, jti, at most 5 minutes', () => {
  const t = amoToken(ISS, SECRET, 1000, 'id-1');
  const [h, c, s] = t.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'HS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.deepEqual(claims, { iss: ISS, jti: 'id-1', iat: 1000, exp: 1240 });
  assert.ok(claims.exp - claims.iat <= 300);
  assert.equal(s, crypto.createHmac('sha256', SECRET).update(`${h}.${c}`).digest('base64url'));
  assert.notEqual(amoToken(ISS, SECRET).split('.')[1], amoToken(ISS, SECRET).split('.')[1], 'a fresh jti each time');
  assert.throws(() => amoToken('me', SECRET), /issuer/);
  assert.throws(() => amoToken(ISS, ''), /secret/);
});

test('key file: issuer and secret in any layout; errors never quote the file', () => {
  for (const text of [`${ISS}\n${SECRET}\n`, `JWT issuer: ${ISS}\nJWT secret: ${SECRET}`, JSON.stringify({ issuer: ISS, secret: SECRET })]) {
    assert.deepEqual(parseKeyFile(text), { issuer: ISS, secret: SECRET });
  }
  for (const bad of ['', SECRET, ISS, `${ISS} user:1:2 ${SECRET}`, `${ISS} ${SECRET} ${'cd'.repeat(32)}`]) {
    try {
      parseKeyFile(bad);
      assert.fail('accepted');
    } catch (e) {
      assert.ok(!e.message.includes(SECRET) && !e.message.includes('12345'), e.message);
    }
  }
});

test('listing file: complete, no e-mail, no banned words, summary within 250', () => {
  const meta = JSON.parse(fs.readFileSync(path.join(HERE, 'store', 'amo-metadata.json'), 'utf8'));
  assert.deepEqual(checkMetadata(meta), []);
  assert.equal(meta.homepage['en-US'], 'https://oys.bio');
  assert.equal(meta.support_url['en-US'], 'https://oys.bio');
  assert.equal(meta.version.license, 'MIT');
  assert.ok(!/@/.test(JSON.stringify(meta).replace(/wallet@oys\.bio/g, '')), 'no e-mail address');
  assert.ok(!/edge/i.test(JSON.stringify(meta)));
  // Mozilla disabled 0.10.8 as "deceptive or misleading" (23 Dec 2026): the listing states every fee, the privacy policy,
  // the servers contacted and the trials, and makes no claims it cannot back
  const d = meta.description['en-US'];
  for (const must of ['2% of the amount', '5% of the amount', '0.01 OYS', '0.05%', 'https://oys.bio/wallet-privacy', 'api.relay.link', 'not anonymous', 'trial']) assert.ok(d.includes(must), must);
  for (const never of [/\bAPR\b/, /\bAPY\b/, /guarantee/i, /unhackable/i, /most secure/i, /bank[- ]grade/i, /\bearn/i, /anonymous(?! *:)/i]) {
    assert.ok(!never.test(d.replace(/not anonymous/gi, '')), String(never));
  }
  assert.match(checkMetadata({ ...meta, support_email: { 'en-US': 'x@y.z' } }).join(), /support_email/);
  assert.match(checkMetadata({ ...meta, summary: { 'en-US': 'NE' + 'AR' } }).join(), /never/);
});

test('client: only addons.mozilla.org, credentials checked before any request', () => {
  assert.throws(() => amoClient({ issuer: ISS, secret: SECRET, api: 'https://evil.example/api/v5' }), /addons\.mozilla\.org/);
  assert.throws(() => amoClient({ issuer: 'x', secret: SECRET }), /issuer/);
  assert.ok(amoClient({ issuer: ISS, secret: SECRET }));
});

test('publish: stops with the hand-listing message while the add-on is not on AMO; submits a version with its source when it is', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amo-'));
  const ff = path.join(dir, 'f.zip'), src = path.join(dir, 's.zip');
  fs.writeFileSync(ff, 'x');
  fs.writeFileSync(src, 'y');
  const meta = JSON.parse(fs.readFileSync(path.join(HERE, 'store', 'amo-metadata.json'), 'utf8'));
  const calls = [];
  const fake = (exists) => ({
    addon: async () => (exists ? { id: 1 } : null),
    versionExists: async () => false,
    upload: async (p, ch) => (calls.push(['upload', p, ch]), 'uuid-1'),
    addVersion: async (g, u, s, vm) => (calls.push(['version', g, u, s, vm.license]), { version: '0.10.8' }),
    createAddon: async () => (calls.push(['create']), { id: 1 }),
  });
  const quiet = () => {};
  await assert.rejects(publish({ client: fake(false), guid: 'wallet@oys.bio', version: '0.10.8', firefoxZip: ff, sourceZip: src, meta, log: quiet }), (e) => e.message === NOT_LISTED_YET);
  assert.equal(calls.length, 0, 'nothing uploaded before the add-on exists');
  assert.match(NOT_LISTED_YET, /by hand/);
  await publish({ client: fake(true), guid: 'wallet@oys.bio', version: '0.10.8', firefoxZip: ff, sourceZip: src, meta, log: quiet });
  assert.deepEqual(calls, [['upload', ff, 'listed'], ['version', 'wallet@oys.bio', 'uuid-1', src, 'MIT']]);
  calls.length = 0;
  await publish({ client: fake(false), guid: 'wallet@oys.bio', version: '0.10.8', firefoxZip: ff, sourceZip: src, meta, validateOnly: true, log: quiet });
  assert.deepEqual(calls, [['upload', ff, 'listed']], 'validate uploads only');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('workflow: only the publish job names the AMO secrets, it runs in production and installs nothing', () => {
  const y = fs.readFileSync(path.join(HERE, '.github', 'workflows', 'publish-firefox-amo.yml'), 'utf8');
  const [build, pub] = y.split(/\n  publish:\n/);
  assert.ok(pub, 'publish job');
  assert.doesNotMatch(build, /\$\{\{\s*secrets\./);
  assert.match(pub, /environment: production/);
  assert.match(pub, /AMO_JWT_ISSUER: \$\{\{ secrets\.AMO_JWT_ISSUER \}\}/);
  assert.match(pub, /AMO_JWT_SECRET: \$\{\{ secrets\.AMO_JWT_SECRET \}\}/);
  assert.doesNotMatch(pub, /npm (ci|install|i )|npx|web-ext/);
  assert.doesNotMatch(y, /echo[^\n]*AMO_JWT|set -x/);
  assert.match(build, /node pack\.mjs firefox && node pack\.mjs firefox-source/);
  for (const u of y.match(/uses: \S+/g)) assert.match(u, /@[0-9a-f]{40}$/, u);
});

test('owner script: dry run by default, the key file is read only after --submit/--validate, never printed', () => {
  const s = fs.readFileSync(path.join(HERE, 'scripts', 'amo-submit.mjs'), 'utf8');
  const dry = s.indexOf("Dry run: nothing was sent");
  const read = s.indexOf('fs.readFileSync(keyFile');
  assert.ok(dry > 0 && read > dry);
  assert.doesNotMatch(s, /console\.\w+\([^)]*(secret|issuer)/);
  const ci = fs.readFileSync(path.join(HERE, '.github', 'scripts', 'amo-publish.mjs'), 'utf8');
  assert.doesNotMatch(ci, /console\.\w+\([^)]*(secret|issuer)/);
  assert.match(ci, /from '\.\.\/\.\.\/tools\/amo-api\.mjs'/);
  assert.match(s, /from '\.\.\/tools\/amo-api\.mjs'/);
});
