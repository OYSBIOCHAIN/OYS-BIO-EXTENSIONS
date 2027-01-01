// The Email tab of the home and its two screens. What shows here is the background's own reading of OysBio Chain (mail-watch.js):
// plain text only. Nothing of a message becomes HTML, a link or a picture, and the popup never asks email.oys.bio for anything;
// writing, replying and attachments open email.oys.bio in a tab of its own.
// What a letter became in OysBio Mail (read, starred, in Trash, deleted) comes with the background's answer (mail-sync.js), and
// letters can be marked read or unread, starred, deleted (moved to Trash, with Undo) and moved back: one from the menu of its row
// or from the open letter, several at once after Select. A change shows at once; the background keeps it and sends it.
import { MAIL_SITE, textHtml, senderOf, receiversOf, sizeWords, authWords } from './core/mail-inbox.js';
import { FIELD_OF, ID_RE, IDS_MAX } from './core/mail-sync.js';
import { html, joinHtml, setHTML } from './core/safe-html.js';

const POLL = 2500; // while the chain is read for the first time
const POLL_SLOW = 10_000; // while the network fails
const PEEK_EVERY = 30_000;
const LOOK_EVERY = 15_000; // a look of the chain when the tab is drawn again, at most this often (polling aside)
const ROWS = 5; // rows in the home tab
const UNDO_MS = 6000; // how long "Moved to Trash · Undo" stays
const DROPPED = { quota: 'mailbox full', size: 'too large', store: 'could not be stored' };
const ERRORS = {
  network: 'OysBio Chain did not answer. The wallet tries again in a minute.',
  keys: 'This account could not make its mail keys.',
  chain: 'The RPC set for OysBio Chain is another network. Check Settings, Networks.',
};
const READING = 'From OysBio Chain, with keys made on this computer. No server learns who reads.';

/** h: the popup's helpers (popup.js): call, esc, ic, rings, avatar, head, top, noteHtml, go, render, st, view, tab, allNow, nameOf, unreadOf, loadInbox */
export function makeMailUi(h) {
  let mail = null; // the last answer of mailList (or of mailMark)
  let mailFor = ''; // the account it was read for
  let fault = ''; // the background did not answer
  let pending = null, again = null, timer = null, peeked = 0, seenAt = 0, looked = 0, lookedFor = '';
  // 0.10.22: the Email screen shows the Inbox or Trash; Select picks rows; one row's menu may be open; the last delete can be undone
  let box = 'inbox', picking = false, menu = '', undo = null, undoTimer = null, oops = '', lastName = '';
  const picked = new Set();
  // changes shown before the background answered: key -> { r | t | s: [value, number of the change] }. The changes go to the background
  // one after the other (chain); stamp counts changes made and answered, so a list asked before a change never draws over it.
  const marks = new Map();
  let seq = 0, stamp = 0, chain = Promise.resolve();

  const own = () => { const s = h.st(); return s && s.unlocked && s.accounts && s.accounts[s.selected] ? s.accounts[s.selected].address.toLowerCase() : ''; };
  const ours = () => (mail && mailFor && mailFor === own() ? mail : null);
  const onTab = () => h.view().name === 'home' && h.tab() === 'mail';
  const shows = () => onTab() || h.view().name === 'mail';
  const busyOf = (m) => !!(m && m.on && (m.scanning || m.first || !m.history.done));
  // the tab is on the home of OysBio Chain (Mainnet): mail lives there alone
  const tabbed = () => { const s = h.st(); return !!(s && s.unlocked && s.network && s.network.key === 'mainnet' && !h.allNow()); };

  // the letters as shown: the background's answer with the changes it did not answer yet -> { inbox, trash, unread }, or null.
  // i: the place of a letter among all, so one moved to Trash and back keeps its place.
  function shown() {
    const m = ours();
    if (!m || !m.on) return null;
    const all = [...(Array.isArray(m.list) ? m.list : []), ...(Array.isArray(m.trash) ? m.trash : [])].map((x) => {
      const k = marks.get(x.k);
      if (!k) return x;
      const y = { ...x };
      if (k.r) y.read = k.r[0];
      if (k.s) y.star = k.s[0];
      if (k.t) y.bin = k.t[0];
      return y;
    });
    const order = (a, b) => (Number(a.i) || 0) - (Number(b.i) || 0);
    const inbox = all.filter((x) => !x.bin).sort(order), trash = all.filter((x) => x.bin).sort(order);
    return { inbox, trash, unread: inbox.filter((x) => !x.read).length };
  }
  const rowsIn = (v) => (v ? (box === 'trash' ? v.trash : v.inbox) : []);
  const rowOf = (key) => { const v = shown(); return v ? v.inbox.find((x) => x.k === key) || v.trash.find((x) => x.k === key) || null : null; };

  // ---- words ----
  const when = (sec) => {
    const d = new Date(Number(sec) * 1000);
    if (!Number.isFinite(d.getTime()) || sec <= 0) return '';
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return d.toLocaleDateString('en-GB', d.getFullYear() === now.getFullYear() ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const fullWhen = (sec) => { const d = new Date(Number(sec) * 1000); return Number.isFinite(d.getTime()) && sec > 0 ? d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
  const subjectOf = (m) => (m.s && m.s.trim() ? m.s : 'No subject');
  const avOf = (m, cls = '') => (!m.out && /^0x[0-9a-f]{40}$/.test(m.fa || '') ? h.rings(m.fa, cls) : h.avatar(senderOf(m).name.replace(/@.*/, '') || '?', `mail-out-av ${cls}`));
  const boxWords = (m) => (m && m.box ? `${m.box}@oys.bio` : '');
  const ownName = () => { const s = h.st(); const a = s && s.accounts && s.accounts[s.selected]; const nm = a ? h.nameOf(a.address) : null; return nm ? `${nm.name}@oys.bio` : 'name@oys.bio'; };
  const unread = () => { const v = shown(); return v ? v.unread : h.unreadOf(['mail']); };
  const siteLink = (label, cls = 'btn', test = '') => html`<a class="${cls}" href="${MAIL_SITE}/" target="_blank" rel="noreferrer noopener"${test ? html` data-test="${test}"` : ''}>${h.esc(label)}</a>`;
  const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
  const emails = (n) => (n === 1 ? '1 email' : `${n} emails`);

  // ---- the label of the tab ----
  const tabHtml = () => { const n = unread(); return html`Email${n ? html` <span class="count new">${n > 99 ? '99+' : n}</span>` : ''}`; };
  const tabAria = () => { const n = unread(); return n ? `Email, ${n} unread` : 'Email'; };

  // ---- rows and states ----
  // a row: the letter (opens it, or picks it while selecting), and its menu (read or unread, star, select, delete; in Trash, back to the Inbox)
  function rowHtml(m) {
    const who = senderOf(m), clip = m.att ? html`${h.ic('clip')}` : '', key = h.esc(m.k), on = picked.has(m.k), open = !picking && menu === m.k;
    const lead = picking ? html`<span class="mail-check${on ? ' on' : ''}" aria-hidden="true">${on ? h.ic('check') : ''}</span>` : avOf(m);
    const hit = picking ? html`data-act="mail-pick" data-key="${key}" role="checkbox" aria-checked="${on}"` : html`data-act="mail-open" data-key="${key}"`;
    const ticks = html`${m.star ? html`<span class="mail-star" aria-label="Starred">${h.ic('star')}</span>` : ''}${m.read ? '' : html`<span class="dot" aria-label="Unread"></span>`}`;
    const dots = picking ? '' : html`<button class="mail-dots" data-act="mail-menu" data-key="${key}" type="button" aria-label="More for this email" aria-haspopup="menu" aria-expanded="${open}">${h.ic('more')}</button>`;
    return html`<div class="item mail-row${m.read ? '' : ' new'}${on ? ' picked' : ''}${open ? ' open' : ''}" data-test="mail-row"><button class="mail-hit" ${hit} type="button">${lead}<span class="grow"><span class="mail-who"><span class="mail-name">${h.esc(who.name)}</span>${m.out ? html`<span class="mail-flag" title="From outside OysBio">Outside</span>` : ''}</span><span class="small muted mail-subj">${clip}${h.esc(subjectOf(m))}</span></span><span class="chat-meta"><span class="small muted">${h.esc(when(m.d))}</span>${ticks ? html`<span class="mail-ticks">${ticks}</span>` : ''}</span></button>${dots}${open ? menuHtml(m) : ''}</div>`;
  }
  function menuHtml(m) {
    const key = h.esc(m.k);
    const item = (what, icon, words, cls = '') => html`<button role="menuitem" type="button"${cls ? html` class="${cls}"` : ''} data-act="mail-do" data-do="${what}" data-key="${key}">${h.ic(icon)}${words}</button>`;
    return html`<div class="nmenu mail-menu" role="menu" aria-label="Email actions">${[
      m.bin ? item('restore', 'restore', 'Move to Inbox') : '',
      m.read ? item('unread', 'mail', 'Mark as unread') : item('read', 'read', 'Mark as read'),
      m.star ? item('unstar', 'star', 'Remove star') : item('star', 'star', 'Star'),
      html`<button role="menuitem" type="button" data-act="mail-select" data-key="${key}">${h.ic('check')}Select</button>`,
      m.bin ? '' : item('trash', 'trash', 'Delete', 'danger'),
    ]}</div>`;
  }
  const stateHtml = (icon, title, line, extra = '', test = '') => html`<div class="mail-state"${test ? html` data-test="${test}"` : ''}><span class="fi">${h.ic(icon)}</span><b>${h.esc(title)}</b>${line ? html`<span class="small muted">${h.esc(line)}</span>` : ''}${extra}</div>`;
  const retryHtml = html`<button class="btn ghost mail-retry" data-act="mail-retry" type="button">Try again</button>`;
  // what the list shows when it has no rows, or above them: null when the rows say it all
  function statusOf(m, rows, v = null) {
    if (fault && !m) return stateHtml('alert', 'Email did not open', fault, retryHtml, 'mail-fault');
    if (!m) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
    if (m.locked) return stateHtml('lock', 'The wallet is locked', 'Unlock it to read your mail.', '', 'mail-locked');
    if (m.off) return html`<div class="skeleton"></div><div class="skeleton"></div>`;
    if (rows) return null;
    if (offline()) return stateHtml('globe', 'You are offline', 'Mail shows here when the connection is back.', '', 'mail-offline');
    if (m.err && !busyOf(m)) return stateHtml('alert', 'Could not read your mail', ERRORS[m.err] || ERRORS.network, retryHtml, 'mail-error');
    if (m.first || !m.history.done) {
      const pct = m.first ? 0 : m.history.pct;
      return stateHtml('mail', 'Reading your mail', READING, html`<progress class="mail-bar" max="100" value="${pct}" aria-label="Read ${pct}%"></progress>`, 'mail-scanning');
    }
    if (!m.box) return stateHtml('mail', `Get ${ownName()}`, 'A free mailbox for this account at OysBio Mail. Your mail then shows here.', siteLink(`Get ${ownName()}`, 'btn mail-get', 'mail-get'), 'mail-nobox');
    if (v && v.trash.length) return stateHtml('mail', 'Inbox is empty', 'Deleted email is in Trash.', '', 'mail-empty');
    return stateHtml('mail', 'No email yet', `Mail to ${boxWords(m)} shows here.`, '', 'mail-empty');
  }
  // a line above the rows: the mailbox name no longer held, a failed look, offline, the first reading still going
  function bandHtml(m) {
    const bits = [];
    if (m.boxHeld === false && m.box) bits.push(['warn', `${boxWords(m)} is no longer held by this account. New mail to it may not reach you.`]);
    if (offline()) bits.push(['', 'Offline. This is what was read before.']);
    else if (m.err && !busyOf(m)) bits.push(['warn', ERRORS[m.err] || ERRORS.network]);
    else if (!m.first && !m.history.done) bits.push(['', `Reading older mail · ${m.history.pct}%`]);
    return joinHtml(bits.map(([k, t]) => html`<p class="mail-band${k ? ` ${k}` : ''}">${h.esc(t)}</p>`), '');
  }
  // "Moved to Trash · Undo" for a few seconds after a delete; a change the background refused
  const undoHtml = () => (undo ? html`<div class="mail-undo" role="status" data-test="mail-undo"><span class="grow">${undo.keys.length > 1 ? `${emails(undo.keys.length)} moved to Trash` : 'Moved to Trash'}</span><button class="link" data-act="mail-undo" type="button">Undo</button></div>` : '');
  const oopsHtml = () => (oops ? html`<p class="mail-band warn" role="alert">${h.esc(oops)}</p>` : '');
  // the Email screen: Inbox and Trash, and Select; while selecting: all, how many, and what to do with them
  function toolsHtml(v) {
    const rows = rowsIn(v);
    if (picking) {
      const sel = rows.filter((x) => picked.has(x.k)), n = sel.length, all = n > 0 && n === rows.length;
      const readNext = !n || sel.some((x) => !x.read), starNext = !n || sel.some((x) => !x.star);
      const tool = (what, icon, label, cls = '') => html`<button class="mail-tool${cls}" type="button" data-act="mail-bulk" data-do="${what}" aria-label="${label}" title="${label}"${n ? '' : ' disabled'}>${h.ic(icon)}</button>`;
      return html`<div class="mail-tools picking" role="toolbar" aria-label="Selected email">
      <button class="mail-all" type="button" data-act="mail-all" role="checkbox" aria-checked="${all ? 'true' : n ? 'mixed' : 'false'}"><span class="mail-check${all ? ' on' : n ? ' some' : ''}" aria-hidden="true">${all ? h.ic('check') : n ? html`<i></i>` : ''}</span>All</button>
      <span class="grow small muted" aria-live="polite" data-test="mail-picked">${n ? `${n} selected` : 'Select email'}</span>
      ${box === 'trash' ? tool('restore', 'restore', 'Move to Inbox') : ''}${readNext ? tool('read', 'read', 'Mark as read') : tool('unread', 'mail', 'Mark as unread')}${starNext ? tool('star', 'star', 'Star') : tool('unstar', 'star', 'Remove star', ' starred')}${box === 'trash' ? '' : tool('trash', 'trash', 'Delete', ' danger')}
      <button class="mail-tool" type="button" data-act="mail-cancel" aria-label="Done selecting" title="Done">${h.ic('close')}</button>
    </div>`;
    }
    const chip = (b, words, n, cls) => html`<button class="mail-box${box === b ? ' on' : ''}" type="button" data-act="mail-box" data-box="${b}" aria-pressed="${box === b}">${words}${n ? html` <span class="count${cls}">${n > 99 ? '99+' : n}</span>` : ''}</button>`;
    return html`<div class="mail-tools" role="toolbar" aria-label="Email folders">${chip('inbox', 'Inbox', v.unread, ' new')}${chip('trash', 'Trash', v.trash.length, '')}<span class="grow"></span>${rows.length ? html`<button class="link mail-sel" type="button" data-act="mail-select" data-test="mail-select">${h.ic('check')}Select</button>` : ''}</div>`;
  }

  // the home tab: the newest rows, then the way to all of them, to Trash and to writing
  function homeHtml() {
    const m = ours(), v = shown();
    const rows = v ? v.inbox : [];
    const st = statusOf(m, rows.length, v);
    const links = [];
    if (rows.length > ROWS) links.push(html`<button class="link" data-act="go" data-view="mail" type="button" data-test="mail-all">All email (${rows.length})</button>`);
    if (v && v.trash.length) links.push(html`<button class="link" data-act="mail-trash" type="button" data-test="mail-trash">Trash (${v.trash.length})</button>`);
    links.push(siteLink('Write', 'mail-link', 'mail-write'));
    const foot = html`<div class="list-foot mail-foot">${joinHtml(links, html`<span class="mail-sep" aria-hidden="true">·</span>`)}</div>`;
    if (st !== null) return html`${undoHtml()}${st}${m && m.on && m.box ? foot : ''}`;
    return html`${undoHtml()}${oopsHtml()}${bandHtml(m)}${rows.slice(0, ROWS).map(rowHtml)}${foot}`;
  }
  // the Email screen: every message kept (the newest 50), in the Inbox or in Trash
  function listBodyHtml() {
    const m = ours(), v = shown();
    const rows = rowsIn(v);
    if (v && box === 'trash') return html`${toolsHtml(v)}${undoHtml()}${oopsHtml()}${rows.length ? rows.map(rowHtml) : stateHtml('trash', 'Trash is empty', 'Email you delete shows here.', '', 'mail-trash-empty')}`;
    const tools = v && (rows.length || v.trash.length) ? toolsHtml(v) : '';
    const st = statusOf(m, rows.length, v);
    return html`${tools}${undoHtml()}${st !== null ? st : html`${oopsHtml()}${bandHtml(m)}${rows.map(rowHtml)}`}`;
  }
  const subOf = () => { const m = ours(); return m && m.on && m.box ? boxWords(m) : 'OysBio Mail'; };

  function listScreen() {
    return html`${h.top(true)}<div class="pad mail-pad">
    ${h.head('Email', html`<span id="mail-sub">${h.esc(subOf())}</span>`)}
    <section class="card list mail-list" id="mail-body" aria-live="polite">${listBodyHtml()}</section>
    ${h.noteHtml()}
    <div class="row"><button class="btn ghost" data-act="go" data-view="home" type="button">Back</button>${siteLink('Write', 'btn', 'mail-write')}</div>
  </div>`;
  }

  // one message: who wrote it, the plain text, what came with it; star, unread and delete at the top; replying is OysBio Mail's
  function messageScreen() {
    const v = h.view();
    const back = html`<button class="pill back" data-act="mail-back" type="button" aria-label="Back">${h.ic('back')}</button>`;
    if (!v.msg) {
      return html`${h.top(true)}<div class="pad mail-pad"><div class="head">${back}<div><h1>Email</h1></div></div>
      <section class="card mail-msg">${v.err ? stateHtml('alert', 'This message did not open', v.err, '', 'mail-open-error') : html`<div class="skeleton"></div><div class="skeleton tall"></div>`}</section>
      <div class="row"><button class="btn ghost" data-act="mail-back" type="button">Back</button></div></div>`;
    }
    const m = v.msg, who = senderOf(m), mine = ours(), got = receiversOf(m, mine && mine.box);
    const marks = [...who.marks];
    if (!m.out && m.sig === 'wallet' && m.nm) marks.unshift({ text: 'Verified sender', tone: 'ok' });
    if (got.away) marks.push({ text: 'Your mailbox is not among the receivers', tone: 'quiet' });
    if (m.out && m.sig === 'gateway') marks.push({ text: 'Delivered by OysBio Mail', tone: 'quiet' });
    const notes = [];
    if (m.from === 'html') notes.push('Shown as plain text.');
    if (m.pics) notes.push(`${m.pics} picture${m.pics > 1 ? 's' : ''} not shown.`);
    if (m.more) notes.push(m.from === 'stored' ? 'The text of this message is stored with OysBio Mail.' : 'The message goes on in OysBio Mail.');
    const files = [...(m.att || []).map((a) => ({ n: a.n, line: sizeWords(a.sz) })), ...(m.dr || []).map((d) => ({ n: d.n, line: `${sizeWords(d.sz)} · not received, ${DROPPED[d.r] || 'not stored'}`, gone: true }))];
    const text = m.text && m.text.trim() ? m.text : m.more ? '' : 'This message has no text.';
    return html`${h.top(true)}<div class="pad mail-pad mail-read">
    <div class="head">${back}<div class="grow"><h1 class="mail-subject" title="${h.esc(subjectOf(m))}">${h.esc(subjectOf(m))}</h1></div>${actsHtml(v.key)}</div>
    <section class="card mail-msg" aria-label="Message">
      <div class="mail-from">${avOf(m)}<span class="grow"><b>${h.esc(who.name)}</b>${who.address ? html`<span class="small muted mail-addr">${h.esc(who.address)}</span>` : ''}</span><span class="small muted mail-date">${h.esc(fullWhen(m.d))}</span></div>
      ${got.line ? html`<p class="small muted mail-to">${h.esc(got.line)}</p>` : ''}
      ${marks.length ? html`<div class="mail-marks">${marks.map((x) => html`<span class="mail-mark ${h.esc(x.tone)}">${h.esc(x.text)}</span>`)}</div>` : ''}
      ${m.out && m.auth ? html`<p class="small muted mail-auth" title="The sender checks OysBio Mail saw">${h.esc(authWords(m.auth))}</p>` : ''}
      <div class="mail-text" id="mail-text" tabindex="0" data-test="mail-text">${textHtml(text)}</div>
      ${notes.length ? html`<p class="small muted mail-note">${h.esc(notes.join(' '))}</p>` : ''}
      ${files.length ? html`<div class="mail-files"><div class="mail-files-head"><span class="small muted">${files.length} attachment${files.length > 1 ? 's' : ''}</span>${siteLink('Open in OysBio Mail', 'mail-link', 'mail-att-open')}</div>${files.slice(0, 3).map((f) => html`<div class="mail-file${f.gone ? ' gone' : ''}">${h.ic('file')}<span class="grow">${h.esc(f.n)}</span><span class="small muted">${h.esc(f.line)}</span></div>`)}${files.length > 3 ? html`<p class="small muted mail-more">and ${files.length - 3} more</p>` : ''}</div>` : ''}
    </section>
    <div class="row"><button class="btn ghost" data-act="mail-back" type="button">Back</button>${siteLink('Reply in OysBio Mail', 'btn', 'mail-reply')}</div>
  </div>`;
  }
  // the open letter's own tools: star, mark unread, delete (in Trash: move back to the Inbox)
  function actsHtml(k) {
    const r = typeof k === 'string' && ID_RE.test(k) ? rowOf(k) : null;
    if (!r) return '';
    const key = h.esc(k), tool = (what, icon, label, cls = '', extra = '') => html`<button class="pill icon${cls}" type="button" data-act="mail-do" data-do="${what}" data-key="${key}" aria-label="${label}" title="${label}"${extra}>${h.ic(icon)}</button>`;
    return html`<div class="mail-acts">${tool(r.star ? 'unstar' : 'star', 'star', r.star ? 'Remove star' : 'Star', r.star ? ' starred' : '', html` aria-pressed="${!!r.star}"`)}${tool('unread', 'mail', 'Mark as unread')}${r.bin ? tool('restore', 'restore', 'Move to Inbox') : tool('trash', 'trash', 'Delete', ' danger')}</div>`;
  }

  // ---- reading ----
  function paint() {
    if (onTab()) { const l = document.getElementById('list'); if (l) setHTML(l, homeHtml()); }
    if (h.view().name === 'mail') {
      const b = document.getElementById('mail-body'); if (b) setHTML(b, listBodyHtml());
      const s = document.getElementById('mail-sub'); if (s) s.textContent = subOf();
    }
    const t = document.querySelector('[data-tab="mail"]');
    if (t) { setHTML(t, tabHtml()); t.setAttribute('aria-label', tabAria()); }
  }
  // after a repaint: the focus back where it was (a row, its menu, a tool)
  function focusOn(sel) {
    const el = typeof document !== 'undefined' && document.querySelector ? document.querySelector(sel) : null;
    if (el && el.focus) el.focus({ preventScroll: true });
    return el;
  }
  // the open menu: upward when it would leave the list below, then into view, its first item focused
  function placeMenu() {
    const el = focusOn('.mail-menu [role="menuitem"]');
    const mn = el && el.closest ? el.closest('.mail-menu') : null;
    if (!mn || !mn.getBoundingClientRect) return;
    const sc = mn.closest('.mail-list, #list'), r = mn.getBoundingClientRect(), row = mn.parentElement.getBoundingClientRect();
    const lim = sc ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    if (r.bottom > lim.bottom - 4 && row.top - lim.top > r.height) mn.classList.add('up');
    mn.scrollIntoView({ block: 'nearest' });
  }
  function schedule() {
    clearTimeout(timer);
    timer = null;
    const m = ours();
    if (shows() && busyOf(m)) timer = setTimeout(() => { timer = null; if (shows()) load(true); }, m.err ? POLL_SLOW : POLL);
  }
  // start: the tab was opened, so this account is read from now on; refresh: a look now (one call to the chain when nothing is new)
  function load(refresh, start = true) {
    // one call at a time; a stronger ask made meanwhile (start, a look) follows it
    if (pending) { again = { refresh: !!(refresh || (again && again.refresh)), start: !!(start || (again && again.start)) }; return pending; }
    const who = own();
    if (!who) return Promise.resolve();
    const at = stamp;
    pending = h.call('mailList', { start, refresh }).then((r) => {
      if (own() !== who) return;
      fault = '';
      if (at !== stamp) return; // a change was made meanwhile: its own answer brings the list
      const was = JSON.stringify(ours());
      mail = r.mail;
      mailFor = who;
      if (JSON.stringify(mail) !== was) paint();
    }).catch((e) => { if (own() === who) { fault = (e && e.message) || 'The wallet did not answer.'; paint(); } })
      .finally(() => { pending = null; const a = again; again = null; if (a) load(a.refresh, a.start); else schedule(); });
    return pending;
  }
  // the notifications of new email are read once the tab or the screen is seen
  function seen() {
    if (!h.unreadOf(['mail']) || Date.now() - seenAt < 2000) return;
    seenAt = Date.now();
    h.call('inboxRead', { network: 'mainnet', view: 'mail' }).then(() => h.loadInbox()).catch(() => {});
  }

  // after every drawing of a screen (popup.js render)
  function after(name) {
    if (name !== lastName) { menu = ''; lastName = name; }
    if (name !== 'mail' && name !== 'mailMsg') { box = 'inbox'; picking = false; picked.clear(); }
    if (!own()) { forget(); const v = h.view(); if (v.name === 'mailMsg') { v.msg = null; v.err = ''; v.opening = false; } return; }
    if (name === 'mail' || (name === 'home' && tabbed() && h.tab() === 'mail')) {
      seen();
      const fresh = Date.now() - looked > LOOK_EVERY || lookedFor !== own();
      if (fresh) { looked = Date.now(); lookedFor = own(); }
      load(fresh);
      return;
    }
    clearTimeout(timer);
    timer = null;
    if (name === 'mailMsg') return openNow();
    // the count on the tab without reading the chain: what the last look kept
    if (name === 'home' && tabbed() && (Date.now() - peeked > PEEK_EVERY || mailFor !== own())) { peeked = Date.now(); load(false, false); }
  }
  function openNow() {
    const v = h.view();
    if (v.msg || v.err || v.opening) return;
    v.opening = true;
    h.call('mailOpen', { key: v.key }).then((r) => {
      if (h.view() !== v) return;
      v.opening = false;
      if (r.locked) { v.err = 'The wallet is locked.'; return h.render(); }
      v.msg = r.message;
      const m = ours(), row = m && m.on ? [...(m.list || []), ...(m.trash || [])].find((x) => x.k === v.key) : null;
      if (row && !row.read) { row.read = true; m.unread = Math.max(0, m.unread - 1); }
      const k = marks.get(v.key);
      if (k && k.r) k.r = [true, k.r[1]];
      return h.render();
    }).catch((e) => { if (h.view() === v) { v.opening = false; v.err = (e && e.message) || 'This message did not open.'; h.render(); } });
  }

  // ---- changes (0.10.22): shown at once, then kept by the background (mailMark), one after the other ----
  function change(keys, action) {
    const field = FIELD_OF[action], who = own();
    const ids = [...new Set(keys)].filter((k) => typeof k === 'string' && ID_RE.test(k)).slice(0, IDS_MAX);
    if (!field || !ids.length || !who) return;
    const [f, val] = field, n = ++seq;
    stamp++;
    for (const k of ids) marks.set(k, { ...(marks.get(k) || {}), [f]: [val, n] });
    menu = '';
    oops = '';
    if (action === 'trash') {
      clearTimeout(undoTimer);
      undo = { keys: ids };
      undoTimer = setTimeout(() => { undoTimer = null; undo = null; paint(); }, UNDO_MS);
    } else if (action === 'restore' && undo) { clearTimeout(undoTimer); undoTimer = null; undo = null; }
    if (action === 'trash' || action === 'restore') { picking = false; picked.clear(); }
    paint();
    chain = chain.then(() => h.call('mailMark', { keys: ids, action })).then((r) => {
      if (own() === who && r && r.mail) { mail = r.mail; mailFor = who; }
    }, () => {
      if (own() !== who) return;
      oops = action === 'trash' ? 'That email could not be deleted. Try again.' : 'That change could not be kept. Try again.';
      if (action === 'trash' && undo && undo.keys === ids) { clearTimeout(undoTimer); undoTimer = null; undo = null; }
    }).then(() => {
      stamp++;
      for (const [k, x] of marks) {
        for (const g of ['r', 't', 's']) if (x[g] && x[g][1] <= n) delete x[g];
        if (!x.r && !x.t && !x.s) marks.delete(k);
      }
      if (own() !== who) return;
      paint();
      if (h.view().name === 'mailMsg' && h.view().msg) h.render();
    }).catch(() => {});
  }

  // ---- clicks (data-act="mail-…") ----
  function click(act, b) {
    const key = (b && b.dataset && b.dataset.key) || '';
    if (act === 'mail-open') { menu = ''; return h.go('mailMsg', { key, back: h.view().name === 'mail' ? 'mail' : 'home' }); }
    if (act === 'mail-back') return h.go(h.view().back === 'mail' ? 'mail' : 'home');
    if (act === 'mail-retry') { fault = ''; if (mail && mail.on) mail = { ...mail, err: null, scanning: true }; paint(); return load(true); }
    if (act === 'mail-menu') {
      menu = menu === key ? '' : key;
      paint();
      if (menu) placeMenu(); else focusOn(`.mail-dots[data-key="${key}"]`);
      return undefined;
    }
    if (act === 'mail-do') {
      const what = b.dataset.do, msg = h.view().name === 'mailMsg';
      if (!FIELD_OF[what]) return undefined;
      change([key], what);
      if (!msg) return focusOn(`.mail-dots[data-key="${key}"]`) || undefined;
      // the letter view: deleted or marked unread, back to the list; else drawn again with its new state
      if (what === 'trash' || what === 'unread') return h.go(h.view().back === 'mail' ? 'mail' : 'home');
      return h.render();
    }
    if (act === 'mail-select') {
      menu = '';
      picking = true;
      picked.clear();
      const r = key ? rowOf(key) : null;
      if (r) picked.add(key);
      if (h.view().name !== 'mail') { box = r && r.bin ? 'trash' : 'inbox'; return h.go('mail'); }
      paint();
      return focusOn(key ? `.mail-hit[data-key="${key}"]` : '.mail-all') || undefined;
    }
    if (act === 'mail-pick') {
      if (picked.has(key)) picked.delete(key); else picked.add(key);
      paint();
      return focusOn(`.mail-hit[data-key="${key}"]`) || undefined;
    }
    if (act === 'mail-all') {
      const rows = rowsIn(shown()), all = rows.length > 0 && rows.every((x) => picked.has(x.k));
      picked.clear();
      if (!all) for (const x of rows) picked.add(x.k);
      paint();
      return focusOn('.mail-all') || undefined;
    }
    if (act === 'mail-bulk') {
      const what = b.dataset.do, ids = rowsIn(shown()).filter((x) => picked.has(x.k)).map((x) => x.k);
      if (FIELD_OF[what] && ids.length) change(ids, what);
      return focusOn(picking ? '.mail-all' : '.mail-sel') || undefined;
    }
    if (act === 'mail-cancel') { picking = false; picked.clear(); paint(); return focusOn('.mail-sel') || undefined; }
    if (act === 'mail-box') { box = b.dataset.box === 'trash' ? 'trash' : 'inbox'; picking = false; picked.clear(); menu = ''; paint(); return focusOn(`.mail-box[data-box="${box}"]`) || undefined; }
    if (act === 'mail-trash') { box = 'trash'; picking = false; picked.clear(); menu = ''; return h.go('mail'); }
    if (act === 'mail-undo') {
      const u = undo;
      clearTimeout(undoTimer);
      undoTimer = null;
      undo = null;
      if (u) change(u.keys, 'restore'); else paint();
      return undefined;
    }
    return undefined;
  }
  // a click outside the open menu closes it (popup.js)
  function closeMenu() { if (!menu) return; menu = ''; paint(); }
  // Escape (popup.js): closes the open menu, else ends selecting. -> true when it did something
  function escape() {
    if (menu) { const k = menu; menu = ''; paint(); focusOn(`.mail-dots[data-key="${k}"]`); return true; }
    if (picking && h.view().name === 'mail') { picking = false; picked.clear(); paint(); focusOn('.mail-sel'); return true; }
    return false;
  }

  // a "New email" alert opened the wallet (background hookAlerts): true once, within ten minutes
  async function fromAlert() {
    try {
      const o = await chrome.storage.session.get('mailOpen');
      if (!o.mailOpen) return false;
      await chrome.storage.session.remove('mailOpen');
      return Date.now() - Number(o.mailOpen.at || 0) < 10 * 60_000;
    } catch { return false; }
  }

  // the notifications list changed (popup.js loadInbox): the count on the tab, and read when the tab is on view
  function inboxChanged() {
    const t = document.querySelector('[data-tab="mail"]');
    if (t) { setHTML(t, tabHtml()); t.setAttribute('aria-label', tabAria()); }
    if (shows()) seen();
  }
  // an account switch, a lock: nothing of the last account stays on view
  function forget() {
    again = null; mail = null; mailFor = ''; fault = ''; looked = 0; lookedFor = ''; clearTimeout(timer); timer = null;
    box = 'inbox'; picking = false; picked.clear(); menu = ''; oops = ''; clearTimeout(undoTimer); undoTimer = null; undo = null; marks.clear(); stamp++;
  }

  return { tabbed, tabHtml, tabAria, homeHtml, listScreen, messageScreen, after, click, closeMenu, escape, fromAlert, inboxChanged, forget };
}
