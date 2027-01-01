// Store packages (0.10.8): Chrome takes the dist folder as is; Firefox gets a transformed manifest and a source package.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { firefoxManifest, zip, sourceAllowed, SOURCE_TOP, FIREFOX_ID, FIREFOX_MIN } from '../tools/stores.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const chrome = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'src', 'manifest.json'), 'utf8'));

test('firefox manifest: event page module, no side panel, gecko id and minimum version, no Chrome minimum', () => {
  const f = firefoxManifest(chrome);
  assert.deepEqual(f.background, { scripts: ['background.js'], type: 'module' });
  assert.equal(f.side_panel, undefined);
  assert.ok(!f.permissions.includes('sidePanel'));
  assert.deepEqual(f.permissions, chrome.permissions.filter((p) => p !== 'sidePanel'));
  assert.equal(f.minimum_chrome_version, undefined);
  assert.equal(f.browser_specific_settings.gecko.id, FIREFOX_ID);
  assert.equal(FIREFOX_ID, 'oysbio-wallet@oys.bio', 'the AMO id never changes once listed');
  assert.equal(f.browser_specific_settings.gecko.strict_min_version, FIREFOX_MIN);
  assert.ok(Number.parseFloat(FIREFOX_MIN) >= 128, 'content scripts in the MAIN world need Firefox 128');
  const d = f.browser_specific_settings.gecko.data_collection_permissions;
  assert.ok(Array.isArray(d.required) && d.required.length > 0);
  assert.ok(!d.required.includes('technicalAndInteraction'), 'no telemetry');
});

test('firefox manifest: everything else is the Chrome manifest, and the input is not changed', () => {
  const before = JSON.stringify(chrome);
  const f = firefoxManifest(chrome);
  assert.equal(JSON.stringify(chrome), before);
  for (const k of ['version', 'name', 'description', 'icons', 'action', 'host_permissions', 'optional_permissions', 'content_scripts', 'content_security_policy', 'homepage_url']) {
    assert.deepEqual(f[k], chrome[k], k);
  }
  assert.ok(f.content_scripts.some((c) => c.world === 'MAIN'));
  assert.ok(f.description.length <= 132, 'AMO summary limit');
  assert.throws(() => firefoxManifest({ ...chrome, manifest_version: 2 }), /Manifest V3/);
  assert.throws(() => firefoxManifest({ ...chrome, background: { scripts: ['x.js'] } }), /service_worker/);
});

test('zip: forward-slash names, readable entries, the same bytes every time', () => {
  const entries = [{ name: 'a.txt', data: Buffer.from('hello') }, { name: 'd/b.json', data: Buffer.from('{"x":1}') }];
  const z1 = zip(entries);
  assert.ok(z1.equals(zip(entries)));
  assert.equal(z1.readUInt32LE(0), 0x04034b50);
  // first entry: name and inflated data
  const nameLen = z1.readUInt16LE(26), compLen = z1.readUInt32LE(18);
  assert.equal(z1.subarray(30, 30 + nameLen).toString(), 'a.txt');
  assert.equal(zlib.inflateRawSync(z1.subarray(30 + nameLen, 30 + nameLen + compLen)).toString(), 'hello');
  assert.throws(() => zip([{ name: 'icons\\x.png', data: Buffer.from('') }]), /Bad name/);
  assert.throws(() => zip([{ name: '../x', data: Buffer.from('') }]), /Bad name/);
});

test('source package: never keys, secrets, env files, test seeds, builds or node_modules', () => {
  for (const bad of ['keys/mainnet/key-npm', '.env', 'src/.env.local', 'node_modules/viem/index.js', 'dist/background.js', 'release/x.zip', 'test/quantum-e2e-seed.mjs', 'WALLET-OSYBIO-OWN.txt', 'x.key', 'my-secret.json', 'src/key-amo']) {
    assert.equal(sourceAllowed(bad), false, bad);
  }
  for (const good of ['src/background.js', 'src/core/quantum.js', 'package-lock.json', 'build.mjs', 'tools/stores.mjs', 'src/private/circuits/L.ebb5e1ead6853a47.wasm']) {
    assert.equal(sourceAllowed(good), true, good);
  }
  for (const f of SOURCE_TOP) assert.ok(fs.existsSync(path.join(HERE, '..', f)), f);
});

test('pack.mjs: Chrome + Firefox only (no Edge), Firefox swaps only the manifest', () => {
  const p = fs.readFileSync(path.join(HERE, '..', 'pack.mjs'), 'utf8');
  assert.doesNotMatch(p, /edge/i);
  assert.match(p, /e\.name === 'manifest\.json' \? \{ name: e\.name, data: ff \} : e/);
});
