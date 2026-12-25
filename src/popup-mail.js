// The Email tab of the home and its two screens (0.10.21). What shows here is the background's own reading of OysBio Chain (mail-watch.js):
// plain text only. Nothing of a message becomes HTML, a link or a picture, and the popup never asks email.oys.bio for anything; writing,
// replying and attachments open email.oys.bio in a tab of its own.
import { MAIL_SITE, textHtml, senderOf, sizeWords, authWords } from './core/mail-inbox.js';

const POLL = 2500; // while the chain is read for the first time
const POLL_SLOW = 10_000; // while the network fails
const PEEK_EVERY = 30_000;
const LOOK_EVERY = 15_000; // a look of the chain when the tab is drawn again, at most this often (polling aside)
const ROWS = 5; // rows in the home tab
const DROPPED = { quota: 'mailbox full', size: 'too large', store: 'could not be stored' };
const ERRORS = {
  network: 'OysBio Chain did not answer. The wallet tries again in a minute.',
  keys: 'This account could not make its mail keys.',
  chain: 'The RPC set for OysBio Chain is another network. Check Settings, Networks.',
};
const READING = 'From OysBio Chain, with keys made on this computer. No server learns who reads.';

/** h: the popup's helpers (popup.js): call, esc, ic, rings, avatar, head, top, noteHtml, go, render, st, view, tab, allNow, nameOf, unreadOf, loadInbox */
export function makeMailUi(h) {
  let mail = null; // the last answer of mailList
  let mailFor = ''; // the account it was read for
  let fault = ''; // the background did not answer
  let pending = null, again = null, timer = null, peeked = 0, seenAt = 0, looked = 0, lookedFor = '';

  const own = () => { const s = h.st(); return s && s.unlocked && s.accounts && s.accounts[s.selected] ? s.accounts[s.selected].address.toLowerCase() : ''; };
  const ours = () => (mail && mailFor && mailFor === own() ? mail : null);
  const onTab = () => h.view().name === 'home' && h.tab() === 'mail';
  const shows = () => onTab() || h.view().name === 'mail';
  const busyOf = (m) => !!(m && m.on && (m.scanning || m.first || !m.history.done));
  // the tab is on the home of OysBio Chain (Mainnet): mail lives there alone
  const tabbed = () => { const s = h.st(); return !!(s && s.unlocked && s.network && s.network.key === 'mainnet' && !h.allNow()); };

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
  const unread = () => { const m = ours(); return m && m.on ? m.unread : h.unreadOf(['mail']); };
  const siteLink = (label, cls = 'btn', test = '') => `<a class="${cls}" href="${MAIL_SITE}/" target="_blank" rel="noreferrer noopener"${test ? ` data-test="${test}"` : ''}>${h.esc(label)}</a>`;
  const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

  // ---- the label of the tab ----
  const tabHtml = () => { const n = unread(); return `Email${n ? ` <span class="count new">${n > 99 ? '99+' : n}</span>` : ''}`; };
  const tabAria = () => { const n = unread(); return n ? `Email, ${n} unread` : 'Email'; };

  // ---- rows and states ----
  function rowHtml(m) {
    const who = senderOf(m), clip = m.att ? `${h.ic('clip')}` : '';
    return `<button class="item as-btn mail-row${m.read ? '' : ' new'}" data-act="mail-open" data-key="${h.esc(m.k)}" type="button" data-test="mail-row">${avOf(m)}<span class="grow"><span class="mail-who"><span class="mail-name">${h.esc(who.name)}</span>${m.out ? '<span class="mail-flag" title="From outside OysBio">Outside</span>' : ''}</span><span class="small muted mail-subj">${clip}${h.esc(subjectOf(m))}</span></span><span class="chat-meta"><span class="small muted">${h.esc(when(m.d))}</span>${m.read ? '' : '<span class="dot" aria-label="Unread"></span>'}</span></button>`;
  }
  const stateHtml = (icon, title, line, extra = '', test = '') => `<div class="mail-state"${test ? ` data-test="${test}"` : ''}><span class="fi">${h.ic(icon)}</span><b>${h.esc(title)}</b>${line ? `<span class="small muted">${h.esc(line)}</span>` : ''}${extra}</div>`;
  const retryHtml = '<button class="btn ghost mail-retry" data-act="mail-retry" type="button">Try again</button>';
  // what the list shows when it has no rows, or above them: null when the rows say it all
  function statusOf(m, rows) {
    if (fault && !m) return stateHtml('alert', 'Email did not open', fault, retryHtml, 'mail-fault');
    if (!m) return '<div class="skeleton"></div><div class="skeleton"></div>';
    if (m.locked) return stateHtml('lock', 'The wallet is locked', 'Unlock it to read your mail.', '', 'mail-locked');
    if (m.off) return '<div class="skeleton"></div><div class="skeleton"></div>';
    if (rows) return null;
    if (offline()) return stateHtml('globe', 'You are offline', 'Mail shows here when the connection is back.', '', 'mail-offline');
    if (m.err && !busyOf(m)) return stateHtml('alert', 'Could not read your mail', ERRORS[m.err] || ERRORS.network, retryHtml, 'mail-error');
    if (m.first || !m.history.done) {
      const pct = m.first ? 0 : m.history.pct;
      return stateHtml('mail', 'Reading your mail', READING, `<progress class="mail-bar" max="100" value="${pct}" aria-label="Read ${pct}%"></progress>`, 'mail-scanning');
    }
    if (!m.box) return stateHtml('mail', `Get ${ownName()}`, 'A free mailbox for this account at OysBio Mail. Your mail then shows here.', siteLink(`Get ${ownName()}`, 'btn mail-get', 'mail-get'), 'mail-nobox');
    return stateHtml('mail', 'No email yet', `Mail to ${boxWords(m)} shows here.`, '', 'mail-empty');
  }
  // a line above the rows: the mailbox name no longer held, a failed look, offline, the first reading still going
  function bandHtml(m) {
    const bits = [];
    if (m.boxHeld === false && m.box) bits.push(['warn', `${boxWords(m)} is no longer held by this account. New mail to it may not reach you.`]);
    if (offline()) bits.push(['', 'Offline. This is what was read before.']);
    else if (m.err && !busyOf(m)) bits.push(['warn', ERRORS[m.err] || ERRORS.network]);
    else if (!m.first && !m.history.done) bits.push(['', `Reading older mail · ${m.history.pct}%`]);
    return bits.map(([k, t]) => `<p class="mail-band${k ? ` ${k}` : ''}">${h.esc(t)}</p>`).join('');
  }

  // the home tab: the newest rows, then the way to all of them and to writing
  function homeHtml() {
    const m = ours();
    const rows = m && m.on ? m.list : [];
    const st = statusOf(m, rows.length);
    const foot = `<div class="list-foot mail-foot">${rows.length > ROWS ? `<button class="link" data-act="go" data-view="mail" type="button" data-test="mail-all">All email (${rows.length})</button><span class="mail-sep" aria-hidden="true">·</span>` : ''}${siteLink('Write', 'mail-link', 'mail-write')}</div>`;
    if (st !== null) return st + (m && m.on && m.box ? foot : '');
    return bandHtml(m) + rows.slice(0, ROWS).map(rowHtml).join('') + foot;
  }
  // the Email screen: every message kept (the newest 50)
  function listBodyHtml() {
    const m = ours();
    const rows = m && m.on ? m.list : [];
    const st = statusOf(m, rows.length);
    return st !== null ? st : bandHtml(m) + rows.map(rowHtml).join('');
  }
  const subOf = () => { const m = ours(); return m && m.on && m.box ? boxWords(m) : 'OysBio Mail'; };

  function listScreen() {
    return `${h.top(true)}<div class="pad mail-pad">
    ${h.head('Email', `<span id="mail-sub">${h.esc(subOf())}</span>`)}
    <section class="card list mail-list" id="mail-body" aria-live="polite">${listBodyHtml()}</section>
    ${h.noteHtml()}
    <div class="row"><button class="btn ghost" data-act="go" data-view="home" type="button">Back</button>${siteLink('Write', 'btn', 'mail-write')}</div>
  </div>`;
  }

  // one message: who wrote it, the plain text, what came with it; replying is OysBio Mail's
  function messageScreen() {
    const v = h.view();
    const back = `<button class="pill back" data-act="mail-back" type="button" aria-label="Back">${h.ic('back')}</button>`;
    if (!v.msg) {
      return `${h.top(true)}<div class="pad mail-pad"><div class="head">${back}<div><h1>Email</h1></div></div>
      <section class="card mail-msg">${v.err ? stateHtml('alert', 'This message did not open', v.err, '', 'mail-open-error') : '<div class="skeleton"></div><div class="skeleton tall"></div>'}</section>
      <div class="row"><button class="btn ghost" data-act="mail-back" type="button">Back</button></div></div>`;
    }
    const m = v.msg, who = senderOf(m);
    const marks = [...who.marks];
    if (!m.out && m.sig === 'wallet' && m.nm) marks.unshift({ text: 'Verified sender', tone: 'ok' });
    if (m.out && m.sig === 'gateway') marks.push({ text: 'Delivered by OysBio Mail', tone: 'quiet' });
    const notes = [];
    if (m.from === 'html') notes.push('Shown as plain text.');
    if (m.pics) notes.push(`${m.pics} picture${m.pics > 1 ? 's' : ''} not shown.`);
    if (m.more) notes.push(m.from === 'stored' ? 'The text of this message is stored with OysBio Mail.' : 'The message goes on in OysBio Mail.');
    const files = [...(m.att || []).map((a) => ({ n: a.n, line: sizeWords(a.sz) })), ...(m.dr || []).map((d) => ({ n: d.n, line: `${sizeWords(d.sz)} · not received, ${DROPPED[d.r] || 'not stored'}`, gone: true }))];
    const text = m.text && m.text.trim() ? m.text : m.more ? '' : 'This message has no text.';
    return `${h.top(true)}<div class="pad mail-pad mail-read">
    <div class="head">${back}<div class="grow"><h1 class="mail-subject" title="${h.esc(subjectOf(m))}">${h.esc(subjectOf(m))}</h1></div></div>
    <section class="card mail-msg" aria-label="Message">
      <div class="mail-from">${avOf(m)}<span class="grow"><b>${h.esc(who.name)}</b>${who.address ? `<span class="small muted mail-addr">${h.esc(who.address)}</span>` : ''}</span><span class="small muted mail-date">${h.esc(fullWhen(m.d))}</span></div>
      ${marks.length ? `<div class="mail-marks">${marks.map((x) => `<span class="mail-mark ${h.esc(x.tone)}">${h.esc(x.text)}</span>`).join('')}</div>` : ''}
      ${m.out && m.auth ? `<p class="small muted mail-auth" title="The sender checks OysBio Mail saw">${h.esc(authWords(m.auth))}</p>` : ''}
      <div class="mail-text" id="mail-text" tabindex="0" data-test="mail-text">${textHtml(text)}</div>
      ${notes.length ? `<p class="small muted mail-note">${h.esc(notes.join(' '))}</p>` : ''}
      ${files.length ? `<div class="mail-files"><div class="mail-files-head"><span class="small muted">${files.length} attachment${files.length > 1 ? 's' : ''}</span>${siteLink('Open in OysBio Mail', 'mail-link', 'mail-att-open')}</div>${files.slice(0, 3).map((f) => `<div class="mail-file${f.gone ? ' gone' : ''}">${h.ic('file')}<span class="grow">${h.esc(f.n)}</span><span class="small muted">${h.esc(f.line)}</span></div>`).join('')}${files.length > 3 ? `<p class="small muted mail-more">and ${files.length - 3} more</p>` : ''}</div>` : ''}
    </section>
    <div class="row"><button class="btn ghost" data-act="mail-back" type="button">Back</button>${siteLink('Reply in OysBio Mail', 'btn', 'mail-reply')}</div>
  </div>`;
  }

  // ---- reading ----
  function paint() {
    if (onTab()) { const l = document.getElementById('list'); if (l) l.innerHTML = homeHtml(); }
    if (h.view().name === 'mail') {
      const b = document.getElementById('mail-body'); if (b) b.innerHTML = listBodyHtml();
      const s = document.getElementById('mail-sub'); if (s) s.textContent = subOf();
    }
    const t = document.querySelector('[data-tab="mail"]');
    if (t) { t.innerHTML = tabHtml(); t.setAttribute('aria-label', tabAria()); }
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
    pending = h.call('mailList', { start, refresh }).then((r) => {
      if (own() !== who) return;
      fault = '';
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
      const m = ours(), row = m && m.on ? m.list.find((x) => x.k === v.key) : null;
      if (row && !row.read) { row.read = true; m.unread = Math.max(0, m.unread - 1); }
      return h.render();
    }).catch((e) => { if (h.view() === v) { v.opening = false; v.err = (e && e.message) || 'This message did not open.'; h.render(); } });
  }

  // ---- clicks (data-act="mail-…") ----
  function click(act, b) {
    if (act === 'mail-open') return h.go('mailMsg', { key: b.dataset.key, back: h.view().name === 'mail' ? 'mail' : 'home' });
    if (act === 'mail-back') return h.go(h.view().back === 'mail' ? 'mail' : 'home');
    if (act === 'mail-retry') { fault = ''; if (mail && mail.on) mail = { ...mail, err: null, scanning: true }; paint(); return load(true); }
    return undefined;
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
    if (t) { t.innerHTML = tabHtml(); t.setAttribute('aria-label', tabAria()); }
    if (shows()) seen();
  }
  // an account switch, a lock: nothing of the last account stays on view
  function forget() { again = null; mail = null; mailFor = ''; fault = ''; looked = 0; lookedFor = ''; clearTimeout(timer); timer = null; }

  return { tabbed, tabHtml, tabAria, homeHtml, listScreen, messageScreen, after, click, fromAlert, inboxChanged, forget };
}
