// Safe HTML for the popup (0.10.23): every screen is built with the `html` tagged template and reaches the page only through
// setHTML / appendHTML / replaceWithHTML. A value placed in an `html` template is escaped unless it is itself the result of
// `html` (or of text()), so a value from a site, a token, a name or a letter can never become a tag or an attribute. The sinks
// throw on a plain string: markup that skipped `html` cannot be drawn at all. There is no way to mark a plain string as safe.
// No imports: this file is shared by the popup and core helpers and is checked by test/safe-html.test.mjs.

const KEY = Symbol('safe-html');
const ENTITY = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const STRICT = { ...ENTITY, '`': '&#96;', '=': '&#61;' };
const escape = (s) => s.replace(/[&<>"']/g, (c) => ENTITY[c]);

class SafeHTML {
  #markup;
  constructor(key, markup) {
    if (key !== KEY) throw new TypeError('SafeHTML is made only by html``');
    this.#markup = markup;
    Object.freeze(this);
  }
  static is(v) { return v !== null && typeof v === 'object' && #markup in v; }
  static markup(v) { return v.#markup; }
  toString() { return this.#markup; }
}
Object.freeze(SafeHTML.prototype);

// an empty result is the empty string itself: `x ? html`...` : ''` and `rows || empty` read as they always did
const make = (markup) => (markup === '' ? '' : new SafeHTML(KEY, markup));
export const isSafeHTML = (v) => v === '' || SafeHTML.is(v);

// one value inside a template: nothing for null and undefined, numbers and true/false as written (aria-selected="false"),
// arrays one after another, html results as they are, everything else escaped
function part(v) {
  if (v === null || v === undefined) return '';
  if (SafeHTML.is(v)) return SafeHTML.markup(v);
  if (Array.isArray(v)) { let s = ''; for (const x of v) s += part(x); return s; }
  const t = typeof v;
  if (t === 'number' || t === 'bigint' || t === 'boolean') return String(v);
  return escape(String(v));
}

// only as a tag: the fixed text of a template is a frozen array with a frozen .raw of the same length, which a string is not
// (test/safe-html.test.mjs also checks that no file of src calls html( as a function)
export function html(strings, ...values) {
  if (!Array.isArray(strings) || !Object.isFrozen(strings) || !Array.isArray(strings.raw) || !Object.isFrozen(strings.raw)
    || strings.raw.length !== strings.length || values.length !== strings.length - 1) throw new TypeError('html is a template tag: html`...`');
  let s = strings[0];
  for (let i = 0; i < values.length; i++) s += part(values[i]) + strings[i + 1];
  return make(s);
}

// a value as text, exactly as the popup's escape always wrote it (arrays joined with commas, false as "false"); an html result
// passes unchanged, so text(text(x)) is text(x)
export const text = (v) => (SafeHTML.is(v) ? v : make(escape(String(v ?? ''))));
// text from outside (a letter): also ` and = are written as entities, so it reads as text in any place
export const strictText = (v) => make(String(v ?? '').replace(/[&<>"'`=]/g, (c) => STRICT[c]));
// a list of html results with an optional separator (itself html or text)
export const joinHtml = (list, sep = '') => {
  const between = part(sep);
  return make(Array.from(list || [], part).join(between));
};

// links and pictures: only web addresses go into href, only pictures of the wallet itself or inline images into src
export const httpUrl = (u) => (typeof u === 'string' && /^https?:\/\/[^\s\u0000-\u001f\u007f]+$/i.test(u) ? u : '');
export const imageUrl = (u) => (typeof u === 'string' && (/^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[a-z0-9+/=]*$/i.test(u) || /^(icons|media)\/[\w./-]+$/.test(u) && !u.includes('..')) ? u : '');

function markupOf(v) {
  if (v === '') return '';
  if (!SafeHTML.is(v)) throw new TypeError('setHTML takes only html`` results');
  return SafeHTML.markup(v);
}
const WHERE = new Set(['beforebegin', 'afterbegin', 'beforeend', 'afterend']);
// the one place in the popup where markup becomes elements
function put(el, where, markup) {
  if (!WHERE.has(where)) throw new TypeError(`unknown position ${where}`);
  if (markup) el.insertAdjacentHTML(where, markup);
}

// the contents of el become the markup (el.innerHTML = ...)
export function setHTML(el, v) {
  const s = markupOf(v);
  el.replaceChildren();
  put(el, 'beforeend', s);
}
// the markup is added at one of the four positions of insertAdjacentHTML
export function appendHTML(el, v, where = 'beforeend') {
  put(el, where, markupOf(v));
}
// el itself is replaced by the markup (el.outerHTML = ...); an element that is no longer on the page stays as it is
export function replaceWithHTML(el, v) {
  const s = markupOf(v);
  if (!el.parentNode) return;
  put(el, 'beforebegin', s);
  el.remove();
}
