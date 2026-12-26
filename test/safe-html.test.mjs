// Safe HTML for the popup (0.10.23): src/core/safe-html.js escapes every value of an html`` template, and the popup draws
// only through setHTML / appendHTML / replaceWithHTML, which take nothing but html`` results.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { html, text, strictText, joinHtml, httpUrl, imageUrl, isSafeHTML, setHTML, appendHTML, replaceWithHTML } from '../src/core/safe-html.js';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src');
const read = (...p) => fs.readFileSync(path.join(SRC, ...p), 'utf8');
const EVIL = '"><img src=x onerror=alert(1)>';
const s = (v) => String(v);
// the tags of a piece of markup, in order, with their attribute names read the way a browser reads them (quoted values are
// values): a tag gets !on when one of its attributes is an event handler. Enough for these tests: no comments, no CDATA.
const tags = (m) => [...String(m).matchAll(/<\/?([a-z][a-z0-9-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/gi)]
  .map((x) => x[1].toLowerCase() + ([...x[2].matchAll(/\s+([^\s"'>\/=]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g)].some((a) => /^on/i.test(a[1])) ? '!on' : ''));
// a made-up element: what the page would get
const fakeEl = (start = '') => {
  const log = [];
  const el = { html: start, log, parentNode: {},
    replaceChildren() { log.push(['clear']); el.html = ''; },
    insertAdjacentHTML(where, m) { log.push([where, m]); if (where === 'beforeend') el.html += m; else if (where === 'afterbegin') el.html = m + el.html; },
    remove() { log.push(['remove']); } };
  return el;
};

test('html escapes each of the five characters, in text and in attribute values', () => {
  assert.equal(s(html`<p>${'&'}</p>`), '<p>&amp;</p>');
  assert.equal(s(html`<p>${'<'}</p>`), '<p>&lt;</p>');
  assert.equal(s(html`<p>${'>'}</p>`), '<p>&gt;</p>');
  assert.equal(s(html`<p>${'"'}</p>`), '<p>&quot;</p>');
  assert.equal(s(html`<p>${"'"}</p>`), '<p>&#39;</p>');
  assert.equal(s(html`<a title="${'a" onclick="x'}" data-k='${"b' onfocus='y"}'>t</a>`), '<a title="a&quot; onclick=&quot;x" data-k=\'b&#39; onfocus=&#39;y\'>t</a>');
  assert.equal(s(html`<p>${'&amp;'}</p>`), '<p>&amp;amp;</p>', 'an entity in a value is text, written again');
  assert.equal(s(html`<p>${'plain words 123 é 中文'}</p>`), '<p>plain words 123 é 中文</p>');
  assert.equal(s(html`<b>fixed &amp; markup</b>`), '<b>fixed &amp; markup</b>', 'the fixed text of the template is markup');
});

test('html nests: an html result inside another stays markup and is never escaped twice', () => {
  const inner = html`<b>${'<i>'}</b>`;
  assert.equal(s(html`<p>${inner}</p>`), '<p><b>&lt;i&gt;</b></p>');
  assert.equal(s(html`<div>${html`<p>${html`<span>${'&'}</span>`}</p>`}</div>`), '<div><p><span>&amp;</span></p></div>');
  assert.equal(s(html`<p>${text('<x>')}</p>`), '<p>&lt;x&gt;</p>', 'text() is escaped once');
  const once = text('<');
  assert.equal(text(once), once, 'text of an html result is that result');
  assert.equal(s(html`${html`<a>`}${'</a>'}`), '<a>&lt;/a&gt;');
});

test('html: arrays one after another (no commas), null / undefined empty, numbers and true / false as written', () => {
  assert.equal(s(html`<ul>${['a', 'b'].map((x) => html`<li>${x}</li>`)}</ul>`), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(s(html`${[['<'], [html`<br>`, ['>']]]}`), '&lt;<br>&gt;', 'nested arrays, strings escaped, html kept');
  assert.equal(s(html`<p>${[]}</p>`), '<p></p>');
  assert.equal(s(html`<p>${null}${undefined}</p>`), '<p></p>');
  assert.equal(s(html`<p>${0}|${-1.5}|${10n}|${NaN}</p>`), '<p>0|-1.5|10|NaN</p>');
  // a template literal wrote true / false; aria-selected="false" must stay as it was
  assert.equal(s(html`<b aria-selected="${1 === 2}" data-x="${true}"></b>`), '<b aria-selected="false" data-x="true"></b>');
  assert.equal(s(html`${{ toString: () => '<script>' }}`), '&lt;script&gt;', 'an object is its text, escaped');
});

test('html results: frozen, empty is the empty string, and only html`` makes them', () => {
  const h = html`<b>x</b>`;
  assert.ok(Object.isFrozen(h) && isSafeHTML(h));
  assert.equal(html``, '', 'nothing at all is the empty string, so `x || other` reads as before');
  assert.equal(html`${''}${null}`, '');
  assert.ok(isSafeHTML(''));
  assert.equal(JSON.stringify({ h }), '{"h":{}}', 'no toJSON: markup does not leak into stored data');
  for (const bad of ['<b>', new String('<b>'), { toString: () => '<b>' }, Object.create(Object.getPrototypeOf(h)), 0, null, undefined, ['<b>']]) assert.equal(isSafeHTML(bad), false);
  assert.throws(() => new (Object.getPrototypeOf(h).constructor)(Symbol('safe-html'), '<img>'), TypeError);
  assert.throws(() => { h.extra = 1; }, TypeError);
  // a call that is not a template tag
  assert.throws(() => html('<img src=x onerror=alert(1)>'), TypeError);
  assert.throws(() => html(['<img>']), TypeError);
  assert.throws(() => html(Object.freeze(['<img>'])), TypeError);
  assert.throws(() => html(Object.freeze(Object.assign(['<img>'], { raw: ['<img>'] }))), TypeError, 'raw must be frozen too');
  assert.throws(() => html(Object.freeze(Object.assign(['a', 'b'], { raw: Object.freeze(['a', 'b']) }))), TypeError, 'one value per gap');
});

test('the hostile text stays inert everywhere it can be put', () => {
  const places = [
    html`<p>${EVIL}</p>`,
    html`<a href="https://oys.bio/" title="${EVIL}">${EVIL}</a>`,
    html`<input value='${EVIL}'>`,
    html`<ul>${[EVIL, EVIL].map((x) => html`<li data-k="${x}">${x}</li>`)}</ul>`,
    joinHtml([EVIL, html`<b>${EVIL}</b>`], EVIL),
    text(EVIL), strictText(EVIL), html`${text(EVIL)}${[EVIL]}`,
  ];
  for (const m of places.map(s)) {
    assert.ok(!m.includes('<img'), m);
    assert.ok(!tags(m).some((t) => t.startsWith('img') || t.endsWith('!on')), m);
  }
  assert.equal(s(html`<p title="${EVIL}">`), '<p title="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">');
  assert.equal(s(strictText(EVIL)), '&quot;&gt;&lt;img src&#61;x onerror&#61;alert(1)&gt;');
  assert.deepEqual(tags(s(html`<a href="https://oys.bio/" title="${EVIL}">${EVIL}</a>`)), ['a', 'a']);
  // the reader itself sees a handler when there is one
  assert.deepEqual(tags('<p title="a"><img src=x onerror=alert(1)></p>'), ['p', 'img!on', 'p']);
});

test('text and strictText write what the popup\'s escape wrote; strictText also ` and =', () => {
  const old = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  for (const v of ['', 'a&b', '<>"\'', 0, 12.5, false, true, null, undefined, ['a', '<'], { toString: () => 'o<' }, 10n]) assert.equal(s(text(v)), old(v), String(v));
  assert.equal(s(strictText('a=`b`&')), 'a&#61;&#96;b&#96;&amp;');
  assert.equal(strictText(''), '');
});

test('joinHtml: a list with a separator, plain separators escaped, html kept', () => {
  assert.equal(s(joinHtml([html`<b>1</b>`, '2<'], html`<br>`)), '<b>1</b><br>2&lt;');
  assert.equal(s(joinHtml(['a', 'b'], ' & ')), 'a &amp; b');
  assert.equal(joinHtml([]), '');
  assert.equal(joinHtml(null), '');
  assert.equal(s(joinHtml(new Set([html`<i></i>`, html`<u></u>`]))), '<i></i><u></u>', 'any iterable');
});

test('httpUrl and imageUrl: only web addresses go into href, only the wallet\'s pictures or inline images into src', () => {
  for (const ok of ['https://explorer.oys.bio/tx/0xab', 'http://localhost:8545/x?y=1&z="2"', 'HTTPS://EMAIL.OYS.BIO/']) assert.equal(httpUrl(ok), ok);
  for (const bad of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', ' https://x.example', 'https://x.example/\nx', 'https://a b', 'data:text/html,<b>', '//evil.example', 'ftp://x', 'chrome://settings', '', null, undefined, 1, ['https://x']])
    assert.equal(httpUrl(bad), '', String(bad));
  // a checked address is still escaped as an attribute value
  assert.equal(s(html`<a href="${httpUrl('https://x.example/?q="><img>')}">`), '<a href="https://x.example/?q=&quot;&gt;&lt;img&gt;">');
  for (const ok of ['data:image/png;base64,iVBORw0KGgo=', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/webp;base64,AAAA', 'icons/coin.svg', 'icons/chain-base.png', 'media/rings.webm'])
    assert.equal(imageUrl(ok), ok);
  for (const bad of ['javascript:alert(1)', 'data:text/html;base64,PGI+', 'data:image/svg+xml,<svg onload=alert(1)>', 'data:image/png;base64,AA"onerror="x', 'icons/../../keys', '../icons/x.png', 'https://tracker.example/p.gif', '/icons/x.png', 'icons/x y.png', null, 3])
    assert.equal(imageUrl(bad), '', String(bad));
});

test('the sinks take only html results: a plain string throws and nothing is drawn', () => {
  for (const bad of ['<img src=x onerror=alert(1)>', EVIL, new String('<b>'), { toString: () => '<b>' }, 0, null, undefined, ['<b>']]) {
    const el = fakeEl('kept');
    assert.throws(() => setHTML(el, bad), TypeError);
    assert.throws(() => appendHTML(el, bad), TypeError);
    assert.throws(() => appendHTML(el, bad, 'afterbegin'), TypeError);
    assert.throws(() => replaceWithHTML(el, bad), TypeError);
    assert.equal(el.html, 'kept', 'the element is untouched, not even cleared');
    assert.deepEqual(el.log, []);
  }
});

test('setHTML / appendHTML / replaceWithHTML draw exactly the markup, at the right place', () => {
  const el = fakeEl('<p>old</p>');
  setHTML(el, html`<b>${EVIL}</b>`);
  assert.equal(el.html, '<b>&quot;&gt;&lt;img src=x onerror=alert(1)&gt;</b>');
  assert.deepEqual(el.log.map((x) => x[0]), ['clear', 'beforeend']);
  setHTML(el, '');
  assert.equal(el.html, '', 'empty clears and draws nothing');
  appendHTML(el, html`<i>1</i>`);
  appendHTML(el, html`<i>0</i>`, 'afterbegin');
  assert.equal(el.html, '<i>0</i><i>1</i>');
  appendHTML(el, html`<hr>`, 'afterend');
  assert.deepEqual(el.log.at(-1), ['afterend', '<hr>']);
  assert.throws(() => appendHTML(el, html`<i></i>`, 'inside'), TypeError, 'only the four positions');
  const one = fakeEl('x');
  replaceWithHTML(one, html`<div class="note">${'<ok>'}</div>`);
  assert.deepEqual(one.log, [['beforebegin', '<div class="note">&lt;ok&gt;</div>'], ['remove']]);
  const gone = fakeEl('x'); gone.parentNode = null;
  replaceWithHTML(gone, html`<div></div>`);
  assert.deepEqual(gone.log, [], 'an element no longer on the page stays as it is (as outerHTML did)');
});

// ---- the sources: one way in for markup
const POPUP = ['popup.js', 'popup-mail.js'];
const jsFiles = (dir) => fs.readdirSync(path.join(SRC, dir), { withFileTypes: true }).filter((d) => d.isFile() && d.name.endsWith('.js')).map((d) => path.join(dir, d.name));
const ALL = [...jsFiles('.'), ...jsFiles('core')];

test('no file of src writes markup into the page but core/safe-html.js', () => {
  for (const f of ALL) {
    const code = read(f);
    if (f.endsWith('safe-html.js')) { assert.equal((code.match(/insertAdjacentHTML\(/g) || []).length, 1, 'one physical sink'); continue; }
    assert.ok(!/\.(innerHTML|outerHTML)\s*[+]?=(?!=)|insertAdjacentHTML|document\.write|\bsrcdoc\b|DOMParser|createContextualFragment|new Function\b/.test(code), f);
  }
  for (const f of POPUP) {
    const code = read(f);
    assert.ok(!/innerHTML|outerHTML/.test(code), `${f} neither reads nor writes innerHTML`);
    assert.match(code, /import \{[^}]*\bsetHTML\b[^}]*\} from '\.\/core\/safe-html\.js';/, f);
  }
});

test('html is only ever a template tag, and the popup escapes with the shared text()', () => {
  for (const f of ALL) {
    if (f.endsWith('safe-html.js')) continue;
    assert.ok(!/\bhtml\s*\(/.test(read(f).replace(/\/\/[^\n]*/g, '')), `${f} calls html( as a function`);
  }
  const popup = read('popup.js');
  assert.match(popup, /^const esc = escText;/m);
  assert.ok(!/const esc = \(/.test(popup) && !/const esc = \(/.test(read('popup-mail.js')), 'no second, hand-written escape');
  assert.match(read('core', 'permits.js'), /^import \{ html, text as esc \} from '\.\/safe-html\.js';/m);
  assert.match(read('core', 'mail-inbox.js'), /export const textHtml = \(text\) => strictText\(text\);/);
  assert.match(read('core', 'qr.js'), /^import \{ html \} from '\.\/safe-html\.js';/m);
});

test('every link and picture address in the popup is fixed text or checked', () => {
  for (const f of POPUP) {
    const code = read(f);
    for (const m of code.matchAll(/(?<![\w-])(href|src)="\$\{([^}]{0,40})/g)) {
      assert.ok(/^(esc\(httpUrl\(|esc\(imageUrl\(|MAIL_SITE$)/.test(m[2]), `${f}: ${m[0]}`);
    }
    // the other addresses start with fixed text: a web address, the wallet's own page or a picture of the wallet
    for (const m of code.matchAll(/(?<![\w-])(href|src)="([^"$]{1,12})/g)) assert.match(m[2], /^(https:\/\/|popup\.html|icons\/|#)/, `${f}: ${m[0]}`);
  }
});
