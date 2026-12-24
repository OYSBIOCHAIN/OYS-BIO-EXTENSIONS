// OYS-825 (wallet 0.10.10): the extension pages carry their own Content-Security-Policy, stricter than the manifest's.
// The manifest keeps `connect-src https:` because the background worker reads the RPC a user adds; the popup talks only to
// the background, and the private page only to the API of the two OysBio explorers and (0.10.16) to the public RPC of the two
// OysBio networks, for the anchor contract of the private service (test/anchor.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => fs.readFileSync(path.join(HERE, '..', ...p), 'utf8');
const policyOf = (html) => {
  const all = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g)];
  assert.equal(all.length, 1, 'exactly one policy');
  assert.ok(html.indexOf(all[0][0]) < html.indexOf('<script'), 'the policy comes before every script');
  return Object.fromEntries(all[0][1].split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
};
const manifest = () => Object.fromEntries(JSON.parse(read('src', 'manifest.json')).content_security_policy.extension_pages.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));

test('OYS-825: the popup may connect to nothing but the extension itself', () => {
  const p = policyOf(read('src', 'popup.html'));
  assert.deepEqual(p['connect-src'], ["'self'"]);
  assert.deepEqual(p['default-src'], ["'none'"]);
  assert.deepEqual(p['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(p['base-uri'], ["'none'"]);
  assert.deepEqual(p['form-action'], ["'none'"]);
});

test('OYS-825: the private page may connect only to the two OysBio explorers and the two OysBio RPC nodes', () => {
  const p = policyOf(read('src', 'private', 'app.html'));
  assert.deepEqual(p['connect-src'], ["'self'", 'https://explorer.oys.bio', 'https://explorer-testnet.oys.bio', 'https://rpc.oys.bio', 'https://testnet-rpc.oys.bio']);
  assert.deepEqual(p['default-src'], ["'none'"]);
  assert.deepEqual(p['worker-src'], ["'self'"]);
  // every explorer and node the page may read is one the wallet has a host permission for
  const hosts = JSON.parse(read('src', 'manifest.json')).host_permissions;
  for (const o of p['connect-src'].slice(1)) assert.ok(hosts.includes(`${o}/*`), o);
});

test('OYS-825: no page policy allows more than the manifest, and none allows eval or inline code', () => {
  const m = manifest();
  for (const html of [read('src', 'popup.html'), read('src', 'private', 'app.html')]) {
    const p = policyOf(html);
    for (const k of ['script-src', 'style-src', 'img-src', 'font-src', 'media-src', 'worker-src']) {
      for (const v of p[k] || []) assert.ok((m[k] || []).includes(v), `${k} ${v} is in the manifest too`);
    }
    for (const v of Object.values(p).flat()) assert.ok(!["'unsafe-eval'", "'unsafe-inline'", '*', 'https:', 'http:'].includes(v), v);
  }
  // the manifest itself is unchanged: the background needs https: for the RPC a user adds (test/core.test.mjs)
  assert.ok(m['connect-src'].includes('https:'));
});

test('OYS-825: the store workflow publishes only a tag that is on main and matches the version (public clone)', (t) => {
  const dir = path.join(HERE, '..', '.github', 'workflows');
  if (!fs.existsSync(dir)) return t.skip('no workflows here (the wallet inside the chain repository)');
  const files = ['publish-chrome-web-store.yml'].filter((f) => fs.existsSync(path.join(dir, f)));
  if (!fs.existsSync(path.join(dir, 'ci.yml'))) return t.skip('not the public clone (only a copy of a workflow here)');
  assert.equal(files.length, 1, 'the Chrome store workflow (Chrome only)');
  for (const f of files) {
    const y = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.match(y, /merge-base --is-ancestor/, `${f}: the tagged commit must be on main`);
    assert.match(y, /manifest/i, `${f}: the tag is compared with the manifest version`);
  }
});
