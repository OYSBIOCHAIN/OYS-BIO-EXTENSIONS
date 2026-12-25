import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { buildPrivate } from './build-private.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(HERE, 'src');
const OUT = path.join(HERE, 'dist');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(path.join(OUT, 'icons'), { recursive: true });
fs.mkdirSync(path.join(OUT, 'fonts'), { recursive: true });
fs.cpSync(path.join(SRC, 'media'), path.join(OUT, 'media'), { recursive: true });

const STORE = process.argv.includes('--store');
// hybrid signatures (ECDSA + ML-DSA-44) are in every build since 0.10.15, behind the runtime gate of core/pq-account.js (no build flag)
const common = { bundle: true, minify: true, target: 'chrome111', legalComments: 'none', logLevel: 'warning', define: { __OYS_SOON__: STORE ? 'false' : 'true' } };
await build({ ...common, entryPoints: [path.join(SRC, 'background.js'), path.join(SRC, 'popup.js')], outdir: OUT, format: 'esm' });
await build({ ...common, entryPoints: [path.join(SRC, 'content.js'), path.join(SRC, 'inpage.js')], outdir: OUT, format: 'iife' });
// Pay → Scan a QR code: the decoder is its own file, loaded by that screen alone (popup.js imports it only at run time)
await build({ ...common, entryPoints: [path.join(SRC, 'qr-decode.js')], outdir: OUT, format: 'esm' });
await buildPrivate(OUT, common);
for (const f of ['manifest.json', 'popup.html', 'popup.css']) fs.copyFileSync(path.join(SRC, f), path.join(OUT, f));
for (const f of fs.readdirSync(path.join(SRC, 'icons'))) fs.copyFileSync(path.join(SRC, 'icons', f), path.join(OUT, 'icons', f));

for (const f of fs.readdirSync(path.join(SRC, 'fonts'))) fs.copyFileSync(path.join(SRC, 'fonts', f), path.join(OUT, 'fonts', f));

fs.writeFileSync(path.join(HERE, '.build.json'), JSON.stringify({ store: STORE, version: JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8')).version, at: new Date().toISOString() }) + '\n');
const size = (f) => `${f} ${(fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0)} KB`;
console.log(`wallet/dist: ${['background.js', 'popup.js', 'content.js', 'inpage.js', 'qr-decode.js', 'private.js', 'private.css', 'private-worker.js'].map(size).join(', ')}`);
