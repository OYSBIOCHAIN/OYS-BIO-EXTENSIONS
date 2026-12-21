#!/usr/bin/env node
// The private page and the chat of the wallet (src/private/) show the same screens, with the same rules, as app.oys.bio/shielded and
// app.oys.bio/chat (0.10.0: inside the wallet's own window). These files come
// from the app, byte for byte (apart from line ends): node sync-private.mjs copies them, node sync-private.mjs --check compares.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url)), FROM = path.join(HERE, '..', 'explorer', 'web', 'src'), TO = path.join(HERE, 'src', 'private', 'app');
export const FILES = [
  'pages/Shielded.vue', 'pages/Chat.vue', 'components/ChatNote.vue', 'components/Icon.vue', 'lib/chat-client.js', 'lib/chat-crypto.js',
  'lib/shielded-client.js', 'lib/shielded-core.js', 'lib/shielded-worker.js', 'lib/private-tx-core.js', 'lib/private-switch.js', 'lib/format.js',
  'styles/app.css', 'styles/oysbio.css', 'styles/apphost.css', 'styles/dex.css', 'styles/programs.css', 'styles/night.css',
];
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');
export const differing = () => FILES.filter((f) => !fs.existsSync(path.join(TO, f)) || read(path.join(FROM, f)) !== read(path.join(TO, f)));
export const haveSource = () => fs.existsSync(path.join(FROM, FILES[0]));
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) { const d = differing(); console.log(d.length ? `Different from the app: ${d.join(', ')}` : 'The same as the app.'); process.exit(d.length ? 1 : 0); }
  for (const f of FILES) { fs.mkdirSync(path.dirname(path.join(TO, f)), { recursive: true }); fs.writeFileSync(path.join(TO, f), read(path.join(FROM, f))); }
  console.log(`${FILES.length} files taken from the app.`);
}
