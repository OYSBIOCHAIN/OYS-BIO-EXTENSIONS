// Puts the results of test/ui into the public page of the run: one annotation for each part (GitHub shows 10 of a kind for a step), and the
// pictures, small, as text in the summary: an artifact can be opened only by somebody who signed in.   node test/tell.mjs <folder> <name of the iPhone>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [dir, name] = process.argv.slice(2), file = path.join(dir, 'results.txt'), lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : ['FAIL the test did not start'];
const esc = (s) => s.slice(0, 3900).replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
const parts = [];
for (const l of lines) { if (l.startsWith('== ') || !parts.length) parts.push([]); parts.at(-1).push(l); }
// few parts that went well go together, so nothing is left out
const good = parts.filter((p) => !p.some((l) => l.startsWith('FAIL'))), bad = parts.filter((p) => p.some((l) => l.startsWith('FAIL')));
for (const p of bad) console.log(`::error title=${name}::${esc(p.join('\n'))}`);
let note = '';
for (const p of good) { const t = p.join('\n'); if (note && note.length + t.length > 3800) { console.log(`::notice title=${name}::${esc(note)}`); note = ''; } note += (note ? '\n' : '') + t; }
if (note) console.log(`::notice title=${name}::${esc(note)}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  let out = `### ${name}\n`, room = 900_000;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.png')).sort()) {
    const jpg = path.join(dir, f.replace('.png', '.jpg'));
    try { execFileSync('sips', ['-Z', '640', '-s', 'format', 'jpeg', '-s', 'formatOptions', '45', path.join(dir, f), '--out', jpg], { stdio: 'ignore' }); } catch { continue; }
    const b = fs.readFileSync(jpg).toString('base64');
    fs.rmSync(jpg);
    if (b.length > room) continue;
    room -= b.length + 100;
    out += `<details><summary>${f}</summary>\n\n\`\`\`\n${b}\n\`\`\`\n</details>\n`;
  }
  fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, out);
}
