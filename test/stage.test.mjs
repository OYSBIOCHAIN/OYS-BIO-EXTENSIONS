// The ground of the popup: the station drawn by tools/make-stage.mjs, and the light that says coins came in or left (src/stage.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { movement, NEW_FOR } from '../src/stage.js';
import { stage } from '../tools/make-stage.mjs';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

test('the stage is a small inline drawing, the one of tools/make-stage.mjs, and no film is left', () => {
  const html = read('popup.html');
  assert.ok(html.includes(`<div id="stage" aria-hidden="true">${stage()}</div>`), 'node tools/make-stage.mjs');
  assert.ok(stage().length < 9000, `${stage().length} bytes`);
  assert.ok(!/<(video|canvas|img|script|style)\b|style=|\bon\w+=|https?:|href/.test(stage()), 'nothing the page policy would refuse, nothing from outside');
  assert.ok(!fs.existsSync(path.join(SRC, 'media')));
  for (const f of ['popup.html', 'popup.css']) assert.ok(!/rings\.web|<video/.test(read(f)), f);
});

test('the lights move by transform and opacity only, come to rest, and stand still for people who asked for less motion', () => {
  const css = read('popup.css'), frames = [...css.matchAll(/@keyframes (oys-(?:pass|in|out|hop)) \{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)];
  assert.deepEqual(frames.map((m) => m[1]).sort(), ['oys-hop', 'oys-in', 'oys-out', 'oys-pass']);
  for (const [, name, body] of frames) for (const [, prop] of body.matchAll(/([\w-]+):/g)) assert.ok(['transform', 'opacity'].includes(prop), `${name}: ${prop}`);
  assert.ok(!/animation: oys-(pass|in|out|hop)[^;]*infinite/.test(css));
  assert.match(css, /prefers-reduced-motion: reduce\) \{ #station, #stage \* \{ transition: none; animation: none !important; \} \}/);
});

const ME = '0x' + 'a'.repeat(40), YOU = '0x' + 'b'.repeat(40), now = 1_800_000_000_000;
const ask = (o) => movement({ address: ME, network: 'mainnet', now, ...o });
const row = (o) => ({ kind: 'tx', hash: '0x1', from: YOU, to: ME, value: '5', ok: true, at: now - 1000, ...o });

test('a sign only for something true and new, and once for each transaction', () => {
  assert.equal(ask({}), null);
  assert.deepEqual(ask({ rows: [row()] }), { kind: 'in', id: '0x1' });
  assert.deepEqual(ask({ rows: [row({ from: ME.toUpperCase().replace('0X', '0x'), to: YOU })] }), { kind: 'out', id: '0x1' });
  assert.equal(ask({ rows: [row()], seen: ['0x1'] }), null);
  assert.equal(ask({ rows: [row({ at: now - NEW_FOR })] }), null, 'an old one');
  assert.equal(ask({ rows: [row({ ok: false })] }), null, 'a failed one');
  assert.equal(ask({ rows: [row({ value: '0' })] }), null, 'nothing moved');
  assert.equal(ask({ rows: [row({ kind: 'token' })] }), null, 'anyone can make a token and send it');
  assert.equal(ask({ rows: [row({ from: ME })] }), null, 'to itself');
  assert.equal(ask({ rows: null, sent: null }), null, 'the explorer did not answer');
});

test('what the wallet sent: its own list, this account and this network only', () => {
  const sent = { hash: '0xAB', from: ME, network: 'mainnet', status: 'pending', at: now - 500 };
  assert.deepEqual(ask({ sent: [sent] }), { kind: 'out', id: '0xab' });
  assert.equal(ask({ sent: [{ ...sent, network: 'testnet' }] }), null);
  assert.equal(ask({ sent: [{ ...sent, from: YOU }] }), null);
  assert.equal(ask({ sent: [{ ...sent, status: 'failed' }] }), null);
  // the same transaction in both lists gives one sign; the newer one goes first
  assert.equal(ask({ sent: [sent], rows: [row({ hash: '0xab', from: ME, to: YOU })], seen: ['0xab'] }), null);
  assert.deepEqual(ask({ sent: [sent], rows: [row()] }), { kind: 'out', id: '0xab' });
});
