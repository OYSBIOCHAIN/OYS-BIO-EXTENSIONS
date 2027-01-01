// Puts the results of test/ui into the public page of the run: one annotation for each part (GitHub shows 10 of a kind for a
// step).   node test/tell.mjs <folder> <name of the iPhone>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [dir, name] = process.argv.slice(2), file = path.join(dir, 'results.txt'), lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : ['FAIL the test did not start'];
const esc = (s) => s.slice(0, 3900).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
const parts = [];
for (const l of lines) { if (l.startsWith('== ') || !parts.length) parts.push([]); parts.at(-1).push(l); }
// few parts that went well go together, so nothing is left out
const good = parts.filter((p) => !p.some((l) => l.startsWith('FAIL'))), bad = parts.filter((p) => p.some((l) => l.startsWith('FAIL')));
if (!process.env.PICTURES) for (const p of bad) console.log(`::error title=${name}::${esc(p.join('\n'))}`);
let note = '';
if (!process.env.PICTURES) for (const p of good) { const t = p.join('\n'); if (note && note.length + t.length > 3800) { console.log(`::notice title=${name}::${esc(note)}`); note = ''; } note += (note ? '\n' : '') + t; }
if (note) console.log(`::notice title=${name}::${esc(note)}`);
// PICTURES: pictures that are shown in the page as text (JPEG, base64, in pieces): an artifact can be opened only by somebody who signed in
const kinds = ['notice', 'warning', 'error'];
let sent = 0;
for (const f of (process.env.PICTURES || '').split(' ').filter((x) => x && fs.existsSync(path.join(dir, `${x}.png`)))) {
  const small = path.join(dir, 'small.jpg');
  execFileSync('sips', ['-Z', '480', '-s', 'format', 'jpeg', '-s', 'formatOptions', '32', path.join(dir, `${f}.png`), '--out', small], { stdio: 'pipe' });
  const all = fs.readFileSync(small).toString('base64').match(/.{1,3900}/g);
  if (sent + all.length > 12) break;
  all.forEach((piece, i) => console.log(`::${kinds[Math.floor(sent++ / 9)]} title=picture ${f} ${i + 1} of ${all.length} on ${name}::${piece}`));
}
