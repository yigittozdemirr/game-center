'use strict';

const S = { games: [], seq: 0, loaded: false, nav: 'all', q: '', genre: '', publisher: '', sort: 'name', detail: null, editing: false, featured: 0, opened: null, cfg: null };
const $ = (sel, el = document) => el.querySelector(sel);
const view = $('#view');

// ---------- language (texts: lang.js) ----------
let lang = 'tr';
const t = (k, ...a) => (L[lang][k] ?? L.en[k] ?? k).replace(/\{(\d)\}/g, (_, i) => a[i]);
const locale = () => (lang === 'en' ? 'en' : 'tr');

function applyStatic() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => (el.textContent = t(el.dataset.i18n)));
  document.querySelectorAll('[data-i18n-ph]').forEach((el) => (el.placeholder = t(el.dataset.i18nPh)));
  document.querySelectorAll('[data-i18n-title]').forEach((el) => (el.title = t(el.dataset.i18nTitle)));
  document.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === lang));
}
function applyTheme() {
  document.documentElement.style.setProperty('--accent', S.cfg?.accent || '#e8293b');
}

const decode = (s) => new DOMParser().parseFromString(s || '', 'text/html').body.textContent; // &quot; etc. in Steam text
const SOURCE = { steam: 'Steam', epic: 'Epic Games', xbox: 'Xbox', ea: 'EA app', ubisoft: 'Ubisoft Connect', gog: 'GOG', riot: 'Riot Games', bnet: 'Battle.net', rockstar: 'Rockstar Games' };
const srcName = (g) => (g.source === 'emu' ? g.emuName : g.source === 'shortcut' ? (lang === 'en' ? 'Shortcut' : 'Kısayol') : SOURCE[g.source]);
// emulator games live in their own tab, not the main library
// The tab's games; genre chips and the company list are counted from these too (only favorites in Favorites)
const inNav = (g) => {
  if (S.nav === 'hidden') return g.hidden;
  if (g.hidden) return false;
  if (S.nav === 'fav') return g.favorite;
  if (S.nav === 'recent') return !!g.lastPlayed;
  return g.source !== 'emu'; // emulator games are in their own tab
};
function ago(ts) {
  if (!ts) return t('never');
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' });
  const m = (ts - Date.now()) / 60000;
  const units = [['minute', 1, 60], ['hour', 60, 24], ['day', 1440, 30], ['month', 43200, 12]];
  for (const [u, size, max] of units) if (Math.abs(m / size) < max) return rtf.format(Math.round(m / size), u);
  return rtf.format(Math.round(m / 525600), 'year');
}
const hours = (min) => (!min ? '' : min < 60 ? t('min', min) : t('hours', new Intl.NumberFormat(locale(), { maximumFractionDigits: 1 }).format(min / 60)));

function toast(msg, bad, ms = 3000) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidePopover();
  el.showPopover(); // shown last = above an open dialog
  el.className = 'show' + (bad ? ' bad' : '');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { el.className = ''; toast.t = setTimeout(() => el.hidePopover(), 300); }, bad ? Math.max(ms, 5000) : ms);
}
const errorText = (e) => t(String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
const safe = (fn) => async (...a) => {
  try { return await fn(...a); } catch (e) { toast(errorText(e), true); }
};

// Transitions started by the user are smooth (View Transitions); background updates are silent.
// kind='hero': only the showcase changes, the rest of the page stays put.
// No transition while a popup is open (What should I play?, image viewer, info box, confirm): the effect snapshots
// the whole page, so the popup flickered
const topLayer = () => [...document.querySelectorAll('dialog[open], .menu:popover-open')].pop(); // the dialog or menu in front, if any
let moving = null; // the transition that is running
function go(fn, kind = 'page') {
  if (topLayer() || matchMedia('(prefers-reduced-motion: reduce)').matches) return fn();
  document.documentElement.dataset.vt = kind;
  const vt = moving = document.startViewTransition(fn);
  vt.finished.catch(() => {}).finally(() => { if (moving === vt) { moving = null; delete document.documentElement.dataset.vt; } });
}
// Meanwhile (0.6 s) the browser gives clicks to no element at all: end the transition and pass the click on
document.addEventListener('click', (e) => {
  if (!moving || e.target !== document.documentElement) return;
  const at = { clientX: e.clientX, clientY: e.clientY };
  moving.finished.finally(() => document.elementFromPoint(at.clientX, at.clientY)?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...at })));
  moving.skipTransition();
}, true);

const colorVars = (g) => {
  const c = g?.colors || {};
  return `--c1:${c.primary || 'var(--accent)'};--c2:${c.secondary || 'color-mix(in srgb, var(--accent) 40%, #000)'};--c3:${c.average || '#1a1b22'}`;
};
function setAmbient(g) {
  const a = $('#ambient');
  a.setAttribute('style', colorVars(g));
  a.classList.toggle('on', !!g?.colors);
}

// ---------- filtering ----------
// Games whose text has every word of the search box
function search(list, textOf) {
  const words = fold(S.q).split(/\s+/).filter(Boolean);
  return words.length ? list.filter((g) => { const text = fold(textOf(g)); return words.every((w) => text.includes(w)); }) : list;
}
const byName = (a, b) => a.name.localeCompare(b.name, locale());
const ORDER = {
  name: byName,
  recent: (a, b) => b.lastPlayed - a.lastPlayed || byName(a, b),
  most: (a, b) => b.playtime - a.playtime || byName(a, b),
};
function visible() {
  let l = search(S.games.filter(inNav), (g) => [g.name, g.publisher, g.developer, srcName(g), ...g.genres].join(' '));
  if (S.genre) l = l.filter((g) => g.genres.includes(S.genre));
  if (S.publisher) l = l.filter((g) => g.publisher === S.publisher);
  if (S.status) l = l.filter((g) => (S.status === 'none' ? !g.status : g.status === S.status));
  if (S.collection) l = l.filter((g) => g.collections.includes(S.collection));
  return l.sort(ORDER[S.nav === 'recent' ? 'recent' : S.sort]);
}

function counts(list, pickFn) {
  const m = new Map();
  for (const g of list) for (const v of [].concat(pickFn(g))) if (v) m.set(v, (m.get(v) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], locale()));
}

function featuredList() {
  const l = S.games.filter((g) => !g.hidden && g.images.hero && g.source !== 'emu');
  const played = l.filter((g) => g.lastPlayed || g.favorite).sort((a, b) => b.favorite - a.favorite || b.lastPlayed - a.lastPlayed);
  return (played.length >= 3 ? played : [...played, ...l.filter((g) => !played.includes(g))]).slice(0, 6);
}

// ---------- pieces ----------
// The heading of every page: its name (and how many), the page's own buttons on the right
const head = (title, count, tools = '') => `<div class="page-head"><h2>${title}${count === undefined ? '' : ` <span>${count}</span>`}</h2><div class="head-tools">${tools}</div></div>`;
// One line of a settings panel: what it is on the left, its control on the right
const setRow = (name, hint, control, tag = 'div') => `<${tag} class="set-row"><span>${name}${hint ? `<small>${hint}</small>` : ''}</span>${control}</${tag}>`;
const chips = (genres, cls = '') => genres.slice(0, 4).map((x) => `<span class="chip ${cls}">${esc(x)}</span>`).join('');

function cover(g) {
  const img = g.images.cover || g.images.hero;
  return img
    ? `<img src="${esc(img)}" alt="" loading="lazy">`
    : `<div class="cover-fallback">${g.images.icon ? `<img src="${esc(g.images.icon)}" alt="">` : ''}<span>${esc(g.name)}</span></div>`;
}

function card(g) {
  const vt = S.opened === g.key ? 'view-transition-name:banner;' : '';
  return `<div class="card${g.loading ? ' loading' : ''}${g.running ? ' running' : ''}" data-open="${esc(g.key)}" style="${vt}${colorVars(g)}" tabindex="0">
    ${cover(g)}
    <button class="card-fav${g.favorite ? ' on' : ''}" data-fav="${esc(g.key)}" title="${t('fav')}">${icon('star')}</button>
    ${playBtn(g, 'card-play')}
    <div class="card-info"><b>${esc(g.name)}</b><small>${esc(hours(g.playtime) || g.publisher || srcName(g))}</small></div>
  </div>`;
}

// ---------- statistics ----------
// One series, one color (theme color); values are written next to the bars, details on hover
function renderStats() {
  setAmbient(null);
  const games = S.games.filter((g) => !g.hidden);
  const total = games.reduce((a, g) => a + g.playtime, 0);
  const top = games.filter((g) => g.playtime > 0).sort((a, b) => b.playtime - a.playtime).slice(0, 8);
  const plat = new Map();
  for (const g of games) if (g.playtime) plat.set(srcName(g), (plat.get(srcName(g)) || 0) + g.playtime);
  const platList = [...plat].sort((a, b) => b[1] - a[1]);
  const dayKey = (ms) => new Date(ms).toLocaleDateString('sv');
  const days = Array.from({ length: 14 }, (_, i) => {
    const ms = Date.now() - (13 - i) * 864e5;
    const k = dayKey(ms);
    return { ms, min: games.reduce((a, g) => a + (g.days?.[k] || 0), 0) };
  });
  const week = days.slice(7).reduce((a, d) => a + d.min, 0);
  const maxDay = Math.max(1, ...days.map((d) => d.min));
  const dayFmt = new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric' });
  const longFmt = new Intl.DateTimeFormat(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
  const statusCount = (st) => games.filter((g) => g.status === st).length;
  const hbars = (rows, max) => rows.map(([label, min, key]) => `<button class="hbar"${key ? ` data-open="${esc(key)}"` : ''} data-tip="${esc(label)}: ${esc(hours(min))}">
      <span class="hb-label">${esc(label)}</span><span class="hb-track"><span class="hb-fill" style="width:${Math.max(1.5, (min / max) * 100)}%"></span></span><span class="hb-val">${esc(hours(min))}</span>
    </button>`).join('');
  page(`<div class="stats-page">
    ${head(t('nav.stats'))}
    <div class="tiles">
      ${tile(t('totalPlay'), hours(total) || '0')}${tile(t('last7'), hours(week) || '0')}
      ${tile(t('gamesCount'), games.filter((g) => g.source !== 'emu').length, t('emuGames', games.filter((g) => g.source === 'emu').length))}
      ${tile(t('completedCount'), statusCount('completed'), `${t('st_playing')}: ${statusCount('playing')} · ${t('st_backlog')}: ${statusCount('backlog')}`)}
    </div>
    <div class="stats-grid">
      <section class="panel">
        <h3>${t('mostPlayed')}</h3>
        ${top.length ? `<div class="hbars">${hbars(top.map((g) => [g.name, g.playtime, g.key]), top[0].playtime)}</div>` : `<p class="muted">${t('noData')}</p>`}
      </section>
      <section class="panel">
        <h3>${t('byPlatform')}</h3>
        ${platList.length ? `<div class="hbars">${hbars(platList.map(([n, m]) => [n, m]), platList[0][1])}</div>` : `<p class="muted">${t('noData')}</p>`}
      </section>
    </div>
    ${yearBlock()}
    <section class="panel">
      <h3>${t('last14')}</h3>
      <p class="muted small">${t('last14Hint')}</p>
      <div class="cols" role="img" aria-label="${esc(t('last14'))}">
        ${days.map((d) => `<div class="col" data-tip="${esc(longFmt.format(d.ms))}: ${esc(hours(d.min) || '0')}">
          ${d.min === maxDay && d.min > 0 ? `<em>${esc(hours(d.min))}</em>` : ''}
          <span class="col-fill${d.min ? '' : ' zero'}" style="height:${d.min ? Math.max(3, (d.min / maxDay) * 100) : 0}%"></span>
          <small>${esc(dayFmt.format(d.ms))}</small>
        </div>`).join('')}
      </div>
    </section>
  </div>`);
}

// The last 12 months: one square per day, one column per week, brighter = played longer
const loadYear = safe(async () => { S.year = await gc.yearStats(); if (S.nav === 'stats') render(); });
function yearBlock() {
  const { days, streak, top } = S.year || { days: {}, streak: 0, top: null };
  const noon = new Date().setHours(12, 0, 0, 0); // so the change to summer time can't skip or repeat a day
  const dates = Array.from({ length: 365 }, (_, i) => new Date(noon - (364 - i) * 864e5));
  const offset = (dates[0].getDay() + 6) % 7; // weeks start on Monday
  const min = (d) => days[d.toLocaleDateString('sv')] || 0;
  const step = (m) => (!m ? 0 : m < 60 ? 1 : m < 120 ? 2 : m < 240 ? 3 : 4);
  const fmt = (o) => new Intl.DateTimeFormat(locale(), o);
  const long = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const month = fmt({ month: 'short' });
  const weekday = fmt({ weekday: 'short' });
  const played = dates.filter(min);
  const best = played.reduce((a, d) => (!a || min(d) > min(a) ? d : a), null);
  const total = played.reduce((a, d) => a + min(d), 0);
  const weeks = Math.ceil((offset + 365) / 7);
  const fact = (value, label, more = '') => `<div><b>${esc(value)}</b><span>${label}</span>${more ? `<small>${esc(more)}</small>` : ''}</div>`;
  return `<section class="panel year-panel">
    <h3>${t('last12')} <span class="muted">${esc(hours(total))}</span></h3>
    <p class="muted small">${t('yearHint')}</p>
    <div class="year" style="--weeks:${weeks}" role="img" aria-label="${esc(`${t('last12')}: ${hours(total) || 0}, ${t('daysPlayed')}: ${played.length}`)}">
      <div class="year-months">${dates.map((d, i) => (d.getDate() === 1 ? `<span style="grid-column:${Math.floor((offset + i) / 7) + 1}">${month.format(d)}</span>` : '')).join('')}</div>
      <div class="year-names">${[0, 2, 4].map((i) => `<span style="grid-row:${i + 1}">${weekday.format(new Date(2024, 0, 1 + i))}</span>`).join('')}</div>
      <div class="year-days">${dates.map((d, i) => `<i class="s${step(min(d))}"${i ? '' : ` style="grid-row:${offset + 1}"`} data-tip="${esc(long.format(d))}: ${esc(hours(min(d)) || t('notPlayed'))}"></i>`).join('')}</div>
    </div>
    <div class="year-legend">${[t('notPlayed'), `< ${hours(60)}`, `1–${hours(120)}`, `2–${hours(240)}`, `> ${hours(240)}`].map((x, i) => `<span><i class="s${i}"></i>${esc(x)}</span>`).join('')}</div>
    <div class="year-facts">
      ${fact(played.length, t('daysPlayed'))}${fact(t(streak === 1 ? 'nDays1' : 'nDays', streak), t('streak'))}
      ${best ? fact(hours(min(best)), t('bestDay'), fmt({ day: 'numeric', month: 'long' }).format(best)) : ''}
      ${top ? fact(top.name, t('topGame'), hours(top.minutes)) : ''}
    </div>
  </section>`;
}

const tile = (name, value, more = '') => `<div class="panel tile"><span>${name}</span><b>${esc(value)}</b>${more ? `<small>${more}</small>` : ''}</div>`;

// Simple tooltip: shown when hovering any element with data-tip
const tip = document.createElement('div');
tip.id = 'tip';
document.body.append(tip);
document.addEventListener('mousemove', (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (!el) { tip.classList.remove('show'); return; }
  tip.textContent = el.dataset.tip;
  tip.classList.add('show');
  const x = Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8);
  tip.style.transform = `translate(${x}px, ${e.clientY + 16}px)`;
});

// Games per row in the library: 4 / 6 / 8 (remembered on this PC)
S.cols = (() => { try { return [4, 6, 8].includes(+localStorage.getItem('gridCols')) ? +localStorage.getItem('gridCols') : 6; } catch { return 6; } })();
function colsPicker() {
  const squares = (n) => { // small squares in 2 rows representing n columns
    const c = n / 2, w = 16 / c;
    return `<svg viewBox="0 0 16 12" width="16" height="12">${Array.from({ length: n }, (_, i) => `<rect x="${(i % c) * w + 0.5}" y="${Math.floor(i / c) * 6.5}" width="${w - 1.5}" height="5.5" rx="1"/>`).join('')}</svg>`;
  };
  return `<div class="cols-pick" role="group" aria-label="${t('gridSize')}">${[4, 6, 8].map((n) => `<button class="${S.cols === n ? 'on' : ''}" data-cols="${n}" title="${t('perRow', n)}">${squares(n)}</button>`).join('')}</div>`;
}

// Game statuses and the user's own collections
const STATUSES = ['playing', 'completed', 'backlog', 'dropped'];
const allCollections = () => [...new Set(S.games.flatMap((g) => g.collections))].sort((a, b) => a.localeCompare(b, locale()));
const setCollections = safe(async (key, list) => { refresh(await gc.update(key, { collections: list })); });

// ---------- popups ----------
// All of them are native dialogs: Esc or a click beside them closes them, and the page behind can't be used meanwhile.
// Buttons with data-close close, data-copy copies; everything else goes to onClick(button or link).
function popup(html, { cls = 'modal', onClick = () => {}, onClose = () => {} } = {}) {
  const d = document.createElement('dialog');
  d.className = cls;
  d.closedBy = 'any';
  d.innerHTML = html;
  d.addEventListener('close', () => { d.remove(); onClose(d.returnValue); });
  d.addEventListener('click', (e) => {
    e.stopPropagation(); // the page's own click handler is not for popups
    const b = e.target.closest('button, a');
    if (!b) return;
    if ('close' in b.dataset) d.close();
    else if (b.dataset.copy) safe(async () => { await gc.copyText(b.dataset.copy); toast(t('copied')); })();
    else onClick(b, d);
  });
  document.body.append(d);
  d.showModal();
  return d;
}

// Yes/no box (for actions like delete)
const confirmBox = (text, okLabel) => new Promise((resolve) => {
  popup(`<form method="dialog" class="box"><p>${esc(text)}</p><div class="box-foot"><button class="btn-glass" value="">${t('cancel')}</button><button class="btn-play" value="ok" autofocus>${esc(okLabel)}</button></div></form>`, { onClose: (v) => resolve(v === 'ok') });
});

// Electron has no prompt(); a small input box
const ask = (label) => new Promise((resolve) => {
  let value = null;
  const d = popup(`<form class="box"><label>${esc(label)}<input autofocus spellcheck="false"></label><div class="box-foot"><button type="button" class="btn-glass" data-close>${t('cancel')}</button><button class="btn-play">${t('ok')}</button></div></form>`, { onClose: () => resolve(value) });
  $('form', d).onsubmit = (e) => { e.preventDefault(); e.stopPropagation(); value = $('input', d).value.trim(); d.close(); };
});

// "What should I play?": a random game that isn't running, from the visible list (filters included)
function randomPick(exclude) {
  const pool = visible().filter((g) => !g.running && g.key !== exclude);
  if (!pool.length) return;
  const g = pool[Math.floor(Math.random() * pool.length)];
  popup(`<div class="pick-card" style="${colorVars(g)}">
    <div class="pick-cover">${cover(g)}</div>
    <div class="pick-body">
      <small>${t('randomPick')}</small>
      <h2>${esc(g.name)}</h2>
      <div class="d-chips">${chips(g.genres)}</div>
      <p class="muted">${esc([srcName(g), hours(g.playtime) && t('played', hours(g.playtime)), g.lastPlayed ? ago(g.lastPlayed) : t('never')].filter(Boolean).join(' · '))}</p>
      <div class="pick-actions">
        <button class="btn-play" data-p="play" autofocus>${icon('play')}${t('play')}</button>
        <button class="btn-glass" data-p="open">${t('openPage')}</button>
        <button class="btn-glass" data-p="again">${icon('dice')}${t('another')}</button>
      </div>
    </div>
  </div>`, {
    onClick: (b, d) => {
      d.close();
      if (b.dataset.p === 'play') act.play(g.key);
      if (b.dataset.p === 'open') act.open(g.key);
      if (b.dataset.p === 'again') randomPick(g.key);
    },
  });
}

// Right-click menu. The buttons carry the same data attributes as elsewhere, so the page's click handler does the work.
function menu(title, buttons, x, y) {
  const m = document.createElement('div');
  m.className = 'menu';
  m.popover = 'auto'; // closes by itself on Esc or a click elsewhere
  m.innerHTML = `<b class="menu-title">${esc(title)}</b>${buttons}`;
  m.addEventListener('toggle', (e) => { if (e.newState === 'closed') m.remove(); });
  m.addEventListener('click', (e) => { if (e.target.closest('button')) m.hidePopover(); });
  document.body.append(m);
  m.showPopover();
  m.style.left = `${Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8))}px`;
  m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
  $('button:not(:disabled)', m).focus();
}
function gameMenu(key, x, y) {
  const g = S.games.find((v) => v.key === key);
  if (!g) return;
  const k = esc(g.key);
  menu(g.name, `${playBtn(g, '')}
    ${S.detail === g.key ? '' : `<button data-open="${k}">${icon('page')}${t('openPage')}</button>`}
    <button data-fav="${k}" class="${g.favorite ? 'on' : ''}">${icon('star')}${g.favorite ? t('favOn') : t('fav')}</button>
    <div class="menu-status">${STATUSES.map((x) => `<button data-status="${x}" data-key="${k}" class="${g.status === x ? 'on' : ''}">${t('st_' + x)}</button>`).join('')}</div>
    ${g.source === 'steam' ? `<button data-steam-show="${k}">${icon('external')}${t('showInSteam')}</button>` : ''}
    <button data-folder="${k}">${icon('folder')}${t('openFolder')}</button>
    <button data-hide="${k}">${icon(g.hidden ? 'eye' : 'eyeOff')}${g.hidden ? t('unhide') : t('hide')}</button>
    ${g.added ? `<button data-remove-added="${k}">${icon('close')}${t('removeAdded')}</button>` : ''}
    ${g.source === 'emu' ? '' : `<button class="danger" data-uninstall="${k}">${icon('trash')}${t('uninstall')}</button>`}`, x, y);
}

// Official Steam announcements on the game page (loaded on first open, kept for the session)
S.news = {};
function newsBlock(g) {
  const id = g.steamAppId;
  if (!id || g.source === 'emu') return '';
  const items = S.news[id];
  if (items === undefined) {
    S.news[id] = null; // loading
    gc.steamNews(id).then((list) => { S.news[id] = list; if (S.detail === g.key) render(); }).catch(() => { delete S.news[id]; });
    return '';
  }
  if (!items || !items.length) return '';
  const fmt = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  return `<div>
    <div class="section-head"><h3>${t('news')}</h3></div>
    <div class="news-list">${items.slice(0, 4).map((n) => `<a class="news" href="${esc(n.url)}" target="_blank">
      <small>${esc(fmt.format(n.date))}</small><b>${esc(n.title)}</b><p>${esc(n.text)}</p>
    </a>`).join('')}</div>
  </div>`;
}

// Achievements of a Steam game, from Steam's record on this PC (read again whenever the page opens or the game closes)
S.ach = {};
const loadAch = (key) => gc.achievements(key).then((a) => { S.ach[key] = a; if (S.detail === key) render(); }).catch(() => {});
function achBlock(g) {
  const a = S.ach[g.key];
  if (!a) return '';
  const fmt = new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
  const pct = (n) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: 1 }).format(n / 100);
  const item = (x) => `<div class="ach${x.done ? '' : ' locked'}" data-tip="${esc([x.text, x.rarity && t('achRarity', pct(x.rarity))].filter(Boolean).join(' — '))}">
    ${x.icon ? `<img src="${esc(x.icon)}" alt="" loading="lazy">` : `<i>${icon('trophy')}</i>`}<span><b>${esc(x.name)}</b><small>${esc(x.at ? fmt.format(x.at) : x.rarity ? pct(x.rarity) : '')}</small></span>
  </div>`;
  const group = (title, list) => (list.length ? `<div class="ach-group"><h4>${title}</h4><div class="ach-list">${list.slice(0, 4).map(item).join('')}</div></div>` : '');
  return `<section class="panel d-ach">
    <div class="ach-head"><h3>${t('achievements')}</h3><b>${a.done} / ${a.total}</b></div>
    <div class="ach-bar" role="progressbar" aria-valuenow="${a.done}" aria-valuemax="${a.total}"><span style="width:${(a.done / a.total) * 100}%"></span></div>
    ${group(t('achRecent'), a.unlocked)}${a.done === a.total ? `<p class="muted">${t('achAll')}</p>` : group(t('achNext'), a.locked)}
    <p class="muted small">${t('achSource')}</p>
  </section>`;
}

// Play button: "Playing" while running, "Starting…" while launching (can't be launched twice). On cards it is only the icon.
function playBtn(g, cls) {
  const state = g.running ? 'playing' : g.launching ? 'starting' : '';
  const text = t(state === 'playing' ? 'playingNow' : state ? 'launchingNow' : 'play');
  return `<button class="${cls} ${state}" ${state ? 'disabled' : `data-play="${esc(g.key)}"`} title="${text}">${icon('play')}${cls === 'card-play' ? '' : text}</button>`;
}

function heroBlock() {
  const list = featuredList();
  if (!list.length) return '';
  const i = ((S.featured % list.length) + list.length) % list.length;
  const g = list[i];
  const thumbs = [1, 2].map((k) => list[(i + k) % list.length]).filter((x, k, a) => x !== g && a.indexOf(x) === k);
  setAmbient(g);
  const stats = [g.running ? t('playing') : ago(g.lastPlayed), hours(g.playtime) && t('played', hours(g.playtime))].filter(Boolean);
  return `<div class="hero-row" style="${colorVars(g)}">
    <div class="hero" data-open="${esc(g.key)}" tabindex="0">
      <img class="hero-img" src="${esc(g.images.hero)}" alt="">
      <div class="hero-tags">${chips(g.genres, 'glass')}</div>
      ${g.images.logo ? `<img class="hero-logo" src="${esc(g.images.logo)}" alt="${esc(g.name)}">` : `<h1 class="hero-title">${esc(g.name)}</h1>`}
      <div class="hero-foot">${stats.map((x) => `<span class="chip glass">${esc(x)}</span>`).join('')}</div>
      ${list.length > 1 ? `<button class="hero-nav prev" data-step="-1" title="${t('prev')}">${icon('left')}</button><button class="hero-nav next" data-step="1" title="${t('next')}">${icon('right')}</button>` : ''}
    </div>
    <div class="side">
      <div class="feature-card">
        <h2>${esc(g.name)}</h2>
        <p>${esc(decode(g.description))}</p>
        <div class="feature-meta">${esc([g.publisher, g.releaseDate].filter(Boolean).join(' · '))}</div>
        <div class="feature-actions">${playBtn(g, 'btn-play')}<span class="src">${esc(srcName(g))}</span></div>
      </div>
      <div class="thumbs">${thumbs.map((x) => `<button class="thumb" data-feature="${list.indexOf(x)}"><img src="${esc(x.images.hero)}" alt="${esc(x.name)}"></button>`).join('')}</div>
    </div>
  </div>
  <div class="dots">${list.map((_, k) => `<button class="${k === i ? 'on' : ''}" data-feature="${k}"></button>`).join('')}</div>`;
}

const sortPicker = () => `<select id="f-sort">${[['name', 'sortName'], ['recent', 'sortRecent'], ['most', 'sortMost']].map(([v, k]) => `<option value="${v}"${S.sort === v ? ' selected' : ''}>${t(k)}</option>`).join('')}</select>`;
function filtersBlock(base) {
  const genres = counts(base, (g) => g.genres);
  const pick = (id, all, list, chosen) => `<select id="${id}"><option value="">${t(all)}</option>${list.map(([v, name]) => `<option value="${esc(v)}"${chosen === v ? ' selected' : ''}>${esc(name)}</option>`).join('')}</select>`;
  const counted = (fn) => counts(base, fn).map(([x, n]) => [x, `${x} (${n})`]);
  const cols = counted((g) => g.collections);
  return `<div class="filters">
    <div class="chips-row genres">
      <button class="chip pick${S.genre ? '' : ' on'}" data-genre="">${t('all')}</button>
      ${genres.map(([x, n]) => `<button class="chip pick${S.genre === x ? ' on' : ''}" data-genre="${esc(x)}">${esc(x)} <i>${n}</i></button>`).join('')}
      <button class="chip pick" data-more-genres title="${t('moreGenres')}"></button>
    </div>
    <div class="selects">
      ${pick('f-status', 'allStatuses', [...STATUSES, 'none'].map((x) => [x, t('st_' + x)]), S.status)}
      ${cols.length ? pick('f-col', 'allCollections', cols, S.collection) : ''}
      ${pick('f-pub', 'allCompanies', counted((g) => g.publisher), S.publisher)}
    </div>
  </div>`;
}
// The genres stay on one line; the ones that don't fit wait behind a "+5" button
function fitGenres() {
  const more = $('[data-more-genres]');
  if (!more) return;
  const list = [...more.parentNode.querySelectorAll('[data-genre]')];
  for (const x of [...list, more]) x.hidden = false;
  more.innerHTML = icon('up');
  if (S.allGenres) return;
  const line = list[0].offsetTop;
  let out = 0;
  if (list.at(-1).offsetTop > line) for (const x of list.toReversed()) {
    if (more.offsetTop === line) break;
    if (x.classList.contains('on')) continue;
    x.hidden = true;
    more.textContent = `+${++out}`;
  }
  more.hidden = !out;
}
addEventListener('resize', fitGenres);

function renderHome() {
  const base = S.games.filter(inNav);
  const list = visible();
  const showHero = S.nav === 'all' && !S.q && !S.genre && !S.publisher && !S.status && !S.collection;
  if (!showHero) setAmbient(null);
  const add = `data-add-game>${icon('plus')}${t('addGame')}</button>`;
  const empty = !S.loaded ? t('searching') : S.games.length ? t('noMatch') : `${t('noGames')}<br><button class="btn-play" ${add}`;
  page(`${showHero ? heroBlock() : ''}
    ${head(t('title.' + S.nav), list.length, `${list.length > 1 ? `<button class="btn-glass" data-random>${icon('dice')}${t('randomPick')}</button>` : ''}
      ${S.nav === 'all' ? `<button class="btn-glass" ${add}` : ''}${S.nav === 'recent' ? '' : sortPicker()}${colsPicker()}`)}
    ${base.length ? filtersBlock(base) : ''}
    ${list.length ? `<div class="grid" style="--cols:${S.cols}">${list.map(card).join('')}</div>` : `<div class="empty">${empty}</div>`}`);
  fitGenres();
}

// ---------- Steam games that are not on this PC: a tab of their own, never mixed into the library ----------
const loadOwned = safe(async () => { S.owned = await gc.otherSteamGames(); if (S.nav === 'owned') render(); });
// The name is below the picture: it shows until the picture is there, or if it can't be loaded
const ownedCover = (g) => `<div class="cover-fallback"><span>${esc(g.name)}</span></div>${g.cover ? `<img src="${esc(g.cover)}" alt="" loading="lazy">` : ''}`;
document.addEventListener('error', (e) => { if (e.target.matches?.('.cover-fallback + img')) e.target.remove(); }, true);
const ownedNote = (g) => t(g.unfinished ? 'unfinished' : 'notInstalled');
const owned = (id) => S.owned.games.find((x) => x.id === id);
function renderOwned() {
  setAmbient(null);
  const o = S.owned;
  const all = o?.games || [];
  // Hidden ones have no list of their own: they only appear when their whole name is typed
  const list = [...search(all.filter((g) => !g.hidden), (g) => g.name), ...all.filter((g) => g.hidden && sameName(g.name, S.q))].sort(ORDER[S.sort]);
  const card = (g) => `<div class="card" data-owned="${esc(g.id)}" style="${colorVars()}" tabindex="0">
    ${ownedCover(g)}
    ${g.unfinished || g.hidden ? `<span class="card-note">${t(g.hidden ? 'hiddenNote' : 'unfinished')}</span>` : `<button class="card-play" data-install="${esc(g.id)}" title="${t('install')}">${icon('download')}</button>`}
    <button class="card-hide" data-own-hide="${esc(g.id)}" title="${t(g.hidden ? 'ownedShow' : 'ownedHide')}">${icon(g.hidden ? 'eye' : 'eyeOff')}</button>
    <div class="card-info"><b>${esc(g.name)}</b><small>${esc(hours(g.playtime) || t('never'))}</small></div>
  </div>`;
  const hint = !o ? '' : o.failed ? 'ownedFailed' : o.all ? '' : o.key ? 'ownedOffline' : 'ownedHint';
  const secret = all.some((g) => g.hidden) ? `<br>${t('ownedSecret')}` : '';
  page(`${head(t('title.owned'), list.length, sortPicker() + colsPicker())}
    ${hint ? `<p class="muted hint">${t(hint)}${hint === 'ownedHint' ? ` <button class="link-btn" data-nav="platforms">${t('nav.platforms')}${icon('right')}</button>` : ''}</p>` : ''}
    ${list.length ? `<div class="grid" style="--cols:${S.cols}">${list.map(card).join('')}</div>` : `<div class="empty">${!o ? t('searching') : all.length ? t('noMatch') + secret : t(S.cfg.online ? 'ownedEmpty' : 'ownedNeedsNet')}</div>`}`);
}
// install: Steam's own window asks where to put the game; otherwise its page in Steam opens
const steamGo = safe(async (id, install) => { await gc.steamGo(id, install); if (install) toast(t('installAsk'), false, 5000); });
const hideOwned = safe(async (id) => {
  const hide = !owned(id).hidden;
  await gc.hideSteam(id, hide);
  const g = owned(id); // the list may have been read again meanwhile
  if (!g) return;
  g.hidden = hide;
  render();
  toast(t(hide ? 'ownedHidden' : 'ownedShown', g.name), false, 5000);
});
function ownedMenu(id, x, y) {
  const g = owned(id);
  menu(g.name, `${g.unfinished ? '' : `<button data-install="${esc(id)}">${icon('download')}${t('install')}</button>`}
    <button data-steam-page="${esc(id)}">${icon('external')}${t('showInSteam')}</button>
    <button data-own-hide="${esc(id)}">${icon(g.hidden ? 'eye' : 'eyeOff')}${t(g.hidden ? 'ownedShow' : 'ownedHide')}</button>`, x, y);
}
function ownedGame(id) {
  const g = owned(id);
  popup(`<div class="pick-card" style="${colorVars()}">
    <div class="pick-cover">${ownedCover(g)}</div>
    <div class="pick-body">
      <small>${['Steam', ownedNote(g), g.family && t('family')].filter(Boolean).join(' · ')}</small>
      <h2>${esc(g.name)}</h2>
      <p class="muted">${esc([hours(g.playtime) && t('played', hours(g.playtime)), ago(g.lastPlayed)].filter(Boolean).join(' · '))}</p>
      <div class="pick-actions">
        ${g.unfinished ? '' : `<button class="btn-play" data-p="install" autofocus>${icon('download')}${t('install')}</button>`}
        <button class="btn-glass" data-p="show">${icon('external')}${t('showInSteam')}</button>
        <button class="btn-glass" data-p="hide">${icon(g.hidden ? 'eye' : 'eyeOff')}${t(g.hidden ? 'ownedShow' : 'ownedHide')}</button>
      </div>
    </div>
  </div>`, { onClick: (b, d) => { d.close(); if (b.dataset.p === 'hide') hideOwned(id); else steamGo(id, b.dataset.p === 'install'); } });
}

function renderDetail() {
  const g = S.games.find((x) => x.key === S.detail);
  if (!g) { S.detail = null; return renderHome(); }
  setAmbient(g);
  const row = (k, v) => (v ? `<div class="row"><span>${t(k)}</span><b>${esc(v)}</b></div>` : '');
  const how = { steam: t('fromSteam'), steamOnline: t('fromSteamOnline'), account: t('fromAccount'), tracked: t('measured') }[g.timeSource];
  const shots = (S.shots || []).find((x) => x.folder === g.shotFolder)?.files || [];
  page(`<div class="detail" style="${colorVars(g)}">
    <div class="d-hero">
      ${g.images.hero ? `<img class="d-hero-img" src="${esc(g.images.hero)}" alt="">`
        : g.images.cover ? `<div class="d-hero-img from-cover"><img class="blur" src="${esc(g.images.cover)}" alt=""><img class="front" src="${esc(g.images.cover)}" alt=""></div>` // no banner: build one from the cover
        : '<div class="d-hero-img empty"></div>'}
      <button class="back" data-back>${icon('left')}${t('nav.' + S.nav)}</button>
      <div class="d-hero-content">
        ${g.images.logo ? `<img class="d-logo" src="${esc(g.images.logo)}" alt="${esc(g.name)}">` : `<h1>${esc(g.name)}</h1>`}
        <div class="d-chips">${chips(g.genres, 'glass')}</div>
        <div class="d-actions">
          ${playBtn(g, 'btn-play big')}
          <button class="btn-glass${g.favorite ? ' on' : ''}" data-fav="${esc(g.key)}">${icon('star')}${g.favorite ? t('favOn') : t('fav')}</button>
          ${g.source === 'steam' && g.steamAppId ? `<button class="btn-glass" data-steam-show="${esc(g.key)}">${icon('external')}${t('showInSteam')}</button>` : ''}
          <button class="btn-glass" data-folder="${esc(g.key)}">${icon('folder')}${t('openFolder')}</button>
          <button class="btn-glass" data-edit>${icon('edit')}${t('customize')}</button>
          <button class="btn-glass" data-more="${esc(g.key)}" title="${t('more')}" aria-label="${t('more')}">${icon('more')}</button>
        </div>
      </div>
    </div>
    <div class="tiles">
      ${tile(t('total'), hours(g.playtime) || '—', how)}${tile(t('twoWeeks'), hours(g.playtime2wks) || '—')}
      ${tile(t('lastPlayed'), g.running ? t('playing') : ago(g.lastPlayed))}${tile(t('platform'), srcName(g))}
    </div>
    <div class="d-body">
      <div class="d-main">
        <section class="panel">
          <h3>${t('about')}</h3>
          <p>${esc(decode(g.description)) || `<i class="muted">${t('noDesc')}</i>`}</p>
          ${g.wikiUrl ? `<a class="src-link" href="${esc(g.wikiUrl)}" target="_blank">${t('wikiSource')}${icon('external')}</a>` : ''}
          ${g.loading ? `<p class="muted">${t('loadingInfo')}</p>` : ''}
        </section>
        ${achBlock(g)}
      </div>
      <aside class="panel d-info">
        <div class="row"><span>${t('status')}</span><select id="d-status"><option value="">${t('st_none')}</option>${STATUSES.map((x) => `<option value="${x}"${g.status === x ? ' selected' : ''}>${t('st_' + x)}</option>`).join('')}</select></div>
        <div class="row"><span>${t('collections')}</span><div class="col-chips">${g.collections.map((c) => `<span class="chip col">${esc(c)}<button data-col-rm="${esc(c)}" title="${t('remove')}">${icon('close')}</button></span>`).join('')}<input id="col-new" list="col-list" placeholder="${t('addCollection')}" maxlength="40"><datalist id="col-list">${allCollections().filter((c) => !g.collections.includes(c)).map((c) => `<option value="${esc(c)}">`).join('')}</datalist></div></div>
        ${row('developer', g.developer)}${row('publisher', g.publisher)}${row('release', g.releaseDate)}
        ${row('genres', g.genres.join(', '))}${row('location', g.installDir)}
      </aside>
    </div>
    ${newsBlock(g)}
    ${shots.length ? `<div>
      <div class="section-head"><h3>${t('shots')} <span>${shots.length}</span></h3><button class="link-btn" data-shot-goto="${esc(g.shotFolder)}">${t('all2')}${icon('right')}</button></div>
      <div class="shot-strip">${shots.slice(0, 4).map((f) => `<button class="shot" data-shot="${esc(f.path)}"><img src="${esc(f.thumb)}" alt="" loading="lazy"></button>`).join('')}</div>
    </div>` : ''}
    <form class="panel d-edit${S.editing ? ' open' : ''}" id="edit">
      <h3>${t('customize')}</h3>
      <div class="edit-row">
        <label>${t('displayName')}<input name="name" value="${esc(g.customName)}" placeholder="${esc(g.name)}"></label>
        <div class="launch-field">
          <span>${t('launchPath')}</span>
          <div class="launch-box">
            <code title="${esc(g.customLaunch || g.defaultLaunch)}">${esc(g.customLaunch || `${t('launchDefault')} · ${srcName(g)}`)}</code>
            <button type="button" class="btn-glass" data-launch-pick>${t('choose')}</button>
            ${g.customLaunch ? `<button type="button" class="btn-glass" data-launch-reset>${t('reset')}</button>` : ''}
          </div>
          <small>${t('launchHint')}</small>
        </div>
      </div>
      ${g.source === 'emu' ? '' : `<div class="steam-match">
        <span>${t('steamMatch')} · ${t('steamMatchHint')}</span>
        <div class="match-now">
          ${g.steamTitle ? `<b>${esc(g.steamTitle)}</b><small class="muted">#${esc(g.steamAppId)} · ${g.steamManual ? t('matchManual') : t('matchAuto')}</small>` : `<b class="muted">${t('matchNone')}</b>`}
          ${g.steamManual ? `<button type="button" class="link-btn" data-steam-reset>${t('matchReset')}</button>` : ''}
        </div>
        <div class="launch-box">
          <input id="steam-q" value="${esc(S.steamQ ?? g.name)}" placeholder="${t('steamSearch')}" spellcheck="false">
          <button type="button" class="btn-glass" data-steam-search>${t('searchBtn')}</button>
        </div>
        ${S.steamResults ? (S.steamResults.length ? `<div class="steam-results">${S.steamResults.map((r) => `<button type="button" class="steam-hit${r.id === g.steamAppId ? ' on' : ''}" data-steam-pick="${esc(r.id)}">
          ${r.image ? `<img src="${esc(r.image)}" alt="">` : '<span></span>'}<b>${esc(r.name)}</b><small>#${esc(r.id)}</small>
        </button>`).join('')}</div>` : `<p class="muted">${t('noResults')}</p>`) : ''}
      </div>`}
      <div class="img-edit">
        ${['hero', 'cover', 'logo'].map((k) => `<div class="img-slot">
          <span>${t(k)}</span>
          <div class="img-prev" data-slot="${k}">${g.images[k] ? `<img src="${esc(g.images[k])}" alt="">` : '—'}</div>
          <div class="img-btns">${[['img', 'fromFile'], ['img-url', 'fromUrl'], ['img-grid', 'SteamGridDB'], ...(g.customImages.includes(k) ? [['img-reset', 'reset']] : [])].map(([d, name]) => `<button type="button" class="btn-mini" data-${d}="${k}">${t(name)}</button>`).join('')}</div>
        </div>`).join('')}
      </div>
      <div class="box-foot">
        <button type="button" class="btn-glass" data-refetch>${t('redownload')}</button>
        <button type="button" class="btn-glass" data-edit>${t('cancel')}</button>
        <button type="submit" class="btn-play">${t('save')}</button>
      </div>
    </form>
  </div>`);
}

const PLATFORMS = Object.keys(SOURCE);
const SWATCHES = ['#e8293b', '#ff6a2b', '#f5a524', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899'];
const keycap = (name) => `<button class="keycap${S.capturing === name ? ' wait' : ''}" data-hotkey="${name}">${S.capturing === name ? t('pressKey') : esc(S.cfg[name]) || t('chooseKey')}</button>`;
const toggle = (name, hint, attrs, on) => setRow(name, hint, `<input type="checkbox" ${attrs}${on ? ' checked' : ''}>`, 'label');
const pathRow = (text, attrs) => `<li><span title="${esc(text)}">${esc(text)}</span><button class="btn-icon" ${attrs} title="${t('remove')}">${icon('close')}</button></li>`;
function renderSettings() {
  setAmbient(null);
  const cfg = S.cfg;
  const added = S.games.filter((g) => g.added);
  page(`${head(t('nav.settings'))}
  <div class="settings">
    <section class="panel">
      <h3>${t('appearance')}</h3>
      ${setRow(t('themeColor'), '', `<div class="swatches">
        ${SWATCHES.map((c) => `<button class="swatch${cfg.accent === c ? ' on' : ''}" data-accent="${c}" style="--sw:${c}" title="${c}"></button>`).join('')}
        <label class="swatch custom${SWATCHES.includes(cfg.accent) ? '' : ' on'}" style="--sw:${esc(cfg.accent)}" title="${t('custom')}"><input type="color" id="accent-custom" value="${esc(cfg.accent)}"></label>
      </div>`)}
      ${setRow(t('language'), '', `<div class="lang"><button data-lang="tr" class="${lang === 'tr' ? 'on' : ''}">Türkçe</button><button data-lang="en" class="${lang === 'en' ? 'on' : ''}">English</button></div>`)}
    </section>
    <section class="panel">
      <h3>${t('general')}</h3>
      ${[['online', true], ['checkUpdates', true], ['autostart', false], ['closeToTray', true], ['trayOnLaunch', true]].map(([k, def]) => toggle(t('set_' + k), k === 'online' ? t('set_onlineHint') : '', `data-setting="${k}"`, cfg[k] ?? def)).join('')}
    </section>
    <section class="panel">
      <h3>${t('keysTitle')}</h3>
      ${setRow(t('shotKey'), '', keycap('shotKey'))}
      ${setRow(t('openKey'), t('openKeyHint'), `<div class="set-btns">${cfg.openKey ? `<button class="btn-glass" data-hotkey-off>${t('turnOff')}</button>` : ''}${keycap('openKey')}</div>`)}
      <p class="muted hint">${t('keysHint')}<br>${t('padHint')}</p>
    </section>
    <section class="panel">
      <h3>${t('phone')}</h3>
      ${remoteBlock()}
    </section>
    <section class="panel">
      <h3>${t('extra')}</h3>
      <p class="muted hint">${t('extraHint')}</p>
      ${cfg.folders.length || added.length ? `<ul class="folders">${cfg.folders.map((f, i) => pathRow(f, `data-folder-rm="${i}"`)).join('')}${added.map((g) => pathRow(g.name, `data-remove-added="${esc(g.key)}"`)).join('')}</ul>` : ''}
      <div class="set-btns"><button class="btn-glass" data-folder-add>${icon('folder')}${t('addFolder')}</button><button class="btn-glass" data-add-game>${icon('plus')}${t('addGame')}</button></div>
    </section>
    <section class="panel">
      <h3>${t('dataTitle')}</h3>
      ${setRow(t('shotDir'), `<bdi>${esc(cfg.shotRoot)}</bdi>`, `<div class="set-btns"><button class="btn-glass" data-shot-dir>${t('change')}</button><button class="btn-glass" data-shot-open>${t('open')}</button></div>`)}
      ${setRow(t('backupFile'), t('backupHint'), `<div class="set-btns"><button class="btn-glass" data-export>${t('exportData')}</button><button class="btn-glass" data-import>${t('importData')}</button></div>`)}
      ${setRow(t('dataFolder'), t('dataHint'), `<button class="btn-glass" data-open-data>${t('openData')}</button>`)}
      <p class="muted hint">Ludora · ${t('version', esc(cfg.appVersion))}</p>
    </section>
  </div>`);
}

// Phone remote: on/off, the QR code with the pairing link, and a reset for the pairing code
function remoteBlock() {
  const r = S.remote;
  if (r === undefined) { S.remote = null; gc.getRemote().then((x) => { S.remote = x; if (S.nav === 'settings') render(); }); }
  if (!r) return '';
  const err = r.error ? `<p class="remote-err">${t(r.error)}</p>` : '';
  return `${toggle(t('phoneOn'), r.on ? '' : t('phoneOff'), 'id="remote-on"', r.on)}${err}${r.on && r.qr ? `<div class="remote">
    <div class="qr">${r.qr}</div>
    <div>
      <p>${t('phoneHint')}</p>
      <p class="muted">${t('phoneAddr')}: <code>${esc(r.urls[0].split('#')[0])}</code></p>
      <button class="btn-glass" data-remote-reset>${t('phoneReset')}</button>
    </div>
  </div>
  <p class="muted hint">${t('phoneFirewall')}<br>${t('phoneChrome')}</p>` : ''}`;
}

const loadAccounts = safe(async () => { S.accounts = await gc.getAccounts(); S.steam = S.accounts.launchers.includes('steam'); render(); });
function renderPlatforms() {
  setAmbient(null);
  const a = S.accounts;
  if (!a) { page(''); loadAccounts(); return; }
  const n = (src) => S.games.filter((g) => g.source === src).length;
  const here = (p) => !!n(p) || a.launchers.includes(p);
  const pill = (on, label) => `<span class="pill${on ? ' on' : ''}">${label}</span>`;
  // A connected account: is it fine, when was it read, and the two buttons
  const account = (x, name, src) => `${pill(!x.error, x.error ? t(x.error) : name)}<p class="muted">${x.synced ? t('lastSync', ago(x.synced)) : ''}</p>
    <div class="p-actions"><button class="btn-glass" data-sync>${t('syncNow')}</button><button class="btn-glass danger" data-disconnect="${src}">${t('disconnect')}</button></div>`;
  const connect = (src, input, info, how) => `<div class="p-actions">${input}<button class="btn-play" data-connect="${src}">${t('connect')}</button></div>
    <button class="info-link" data-${info}>${icon('info')}${t(how)}</button>`;
  const body = {
    steam: () => `${pill(!!a.steam.name, a.steam.name ? `${t('connected')} · ${esc(a.steam.name)}` : t('notConnected'))}<p class="muted">${t('localRead')}${a.steam.api ? '' : `<br>${t('steamApiHint')}`}</p>
      ${a.steam.api ? account(a.steam.api, t('steamApiOn'), 'steam') : connect('steam', `<input id="steam-key" placeholder="${t('steamKey')}" spellcheck="false" autocomplete="off">`, 'steam-info', 'steamHowTo')}`,
    xbox: () => (a.xbox ? account(a.xbox, `${t('connected')} · ${esc(a.xbox.name)}`, 'xbox')
      : `${pill(false, t('notConnected'))}<p class="muted">${t('xboxHint')}</p>${connect('xbox', `<input id="xbox-client" placeholder="${t('clientId')}" value="${esc(a.xboxClientId)}" spellcheck="false">`, 'xbox-info', 'howTo')}`),
  };
  const other = (p) => `${pill(here(p), t(here(p) ? 'appHere' : 'appMissing'))}<p class="muted">${t(p === 'epic' ? 'epicHint' : 'localOnly')}</p>`;
  const order = [...PLATFORMS].sort((x, y) => here(y) - here(x)); // the ones on this PC first
  page(`${head(t('nav.platforms'))}
    <p class="muted hint">${t('platformsHint')}</p>
    <div class="p-grid">${order.map((p) => `<section class="panel p-card${here(p) ? '' : ' absent'}">
      <div class="p-head"><h3>${SOURCE[p]}</h3><span class="muted">${t(n(p) === 1 ? 'game1' : 'games', n(p))}</span></div>
      ${(body[p] || other)(p)}
      <div class="p-foot">
        <label class="check"><input type="checkbox" data-platform="${p}"${S.cfg.off.includes(p) ? '' : ' checked'}>${t('inLibrary')}</label>
        ${a.launchers.includes(p) ? `<button class="btn-glass" data-platform-open="${p}">${t('openApp')}</button>` : ''}
      </div>
    </section>`).join('')}</div>`);
}

function renderEmu() {
  setAmbient(null);
  const list = S.cfg.emulators || [];
  const games = S.games.filter((g) => g.source === 'emu' && !g.hidden && (!S.emuFilter || g.emuId === S.emuFilter))
    .sort((a, b) => a.name.localeCompare(b.name, locale()));
  const count = (id) => S.games.filter((g) => g.emuId === id).length;
  page(`${head(t('emus'), undefined, `<button class="btn-glass" data-emu-add>${icon('plus')}${t('addEmu')}</button>`)}
    ${list.length ? `<div class="emu-grid">${list.map((e) => `<div class="panel emu-card${S.emuFilter === e.id ? ' on' : ''}" data-emu-filter="${esc(e.id)}" tabindex="0">
      <div><b>${esc(e.name)}</b><small>${esc([e.system, t('roms', count(e.id))].filter(Boolean).join(' · '))}</small></div>
      <div class="set-btns">${[['open', 'open', 'play'], ['edit', 'edit', 'edit'], ['rm', 'remove', 'trash']].map(([d, name, pic]) => `<button class="btn-icon" data-emu-${d}="${esc(e.id)}" title="${t(name)}">${icon(pic)}</button>`).join('')}</div>
    </div>`).join('')}</div>` : `<div class="empty">${t('emuEmpty')}</div>`}
    ${games.length ? `<div class="section-head"><h3>${t('title.all')} <span>${games.length}</span></h3></div><div class="grid" style="--cols:${S.cols}">${games.map(card).join('')}</div>` : ''}`);
}

function renderShots() {
  setAmbient(null);
  if (!S.shots) { page(''); loadShots(); return; }
  if (S.shotFilter && !S.shots.some((g) => g.folder === S.shotFilter)) S.shotFilter = null; // that game's screenshots were deleted
  const total = S.shots.reduce((a, g) => a + g.files.length, 0);
  const groups = S.shots.filter((g) => !S.shotFilter || g.folder === S.shotFilter);
  const thumb = (f) => `<div class="shot-wrap">
    <button class="shot" data-shot="${esc(f.path)}"><img src="${esc(f.thumb)}" alt="" loading="lazy"></button>
    <div class="shot-acts"><button data-shot-copy="${esc(f.path)}" title="${t('copy')}">${icon('copy')}</button><button data-shot-del="${esc(f.path)}" title="${t('delete')}">${icon('trash')}</button></div>
  </div>`;
  page(`${head(t('shots'), total || undefined, `<button class="btn-glass" data-shot-open>${icon('folder')}${t('showInFolder')}</button>`)}
    ${S.shots.length ? `<div class="chips-row filters">
      <button class="chip pick${S.shotFilter ? '' : ' on'}" data-shot-filter="">${t('all')} <i>${total}</i></button>
      ${S.shots.map((g) => `<button class="chip pick${S.shotFilter === g.folder ? ' on' : ''}" data-shot-filter="${esc(g.folder)}">${esc(g.folder)} <i>${g.files.length}</i></button>`).join('')}
    </div>` : ''}
    ${S.shots.length ? groups.map((grp) => `<div>
      <div class="section-head"><h3>${esc(grp.folder)} <span>${grp.files.length}</span></h3></div>
      <div class="shot-grid">${grp.files.map(thumb).join('')}</div>
    </div>`).join('') : `<div class="empty">${t('shotsEmpty', esc(S.cfg.shotKey))}</div>`}`);
}
const loadShots = safe(async () => { S.shots = await gc.listShots(); render(); });

const copyShot = safe(async (p) => { await gc.copyShot(p); toast(t('copied')); });
async function deleteShot(p) {
  if (!await confirmBox(t('confirmDelete'), t('delete'))) return false;
  try { await gc.deleteShot(p); } catch (e) { toast(errorText(e), true); return false; }
  toast(t('trashed'));
  S.shots = await gc.listShots();
  render();
  return true;
}

// Shows the page; staying on the same page only touches what changed (common.js)
const page = (html) => paint(view, html, `${S.nav}|${S.detail || ''}`);

function render() {
  document.querySelectorAll('.sidebar [data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === (S.detail ? '' : S.nav)));
  $('[data-nav=owned]').hidden = !S.steam || !!S.cfg?.off.includes('steam'); // only with Steam on this PC, and not switched off
  $('#count').textContent = S.games.filter((g) => !g.hidden && g.source !== 'emu').length;
  const top = view.scrollTop;
  if (S.detail) renderDetail();
  else ({ settings: renderSettings, platforms: renderPlatforms, emu: renderEmu, shots: renderShots, stats: renderStats, owned: renderOwned }[S.nav] || renderHome)();
  view.scrollTop = top;
}

// ---------- how to get an Azure Client ID / a Steam Web API key ----------
const link = (url) => `<a href="${url}" target="_blank">${url.replace(/^https:\/\/|[#?].*$|\/$/g, '')}${icon('external')}</a>`;
const helpBox = (title, steps, note, opts) => popup(`<div class="box">
  <h3>${title}</h3>
  <ol>${steps.map((x) => `<li>${x}</li>`).join('')}</ol>
  <p class="muted">${note}</p>
  <div class="box-foot"><button class="btn-glass" data-close autofocus>${t('close')}</button></div>
</div>`, opts);
const AZURE_REDIRECT = 'https://login.microsoftonline.com/common/oauth2/nativeclient';
const xboxInfo = () => helpBox(t('howToTitle'), [
  `${t('az0')} ${link('https://azure.microsoft.com/free/')}`,
  `${t('az1')} ${link('https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade')}`,
  t('az2'), t('az3'),
  `${t('az4')}<div class="copy-row"><code>${AZURE_REDIRECT}</code><button class="btn-glass" data-copy="${AZURE_REDIRECT}">${icon('copy')}${t('copy')}</button></div>`,
  t('az5'),
], t('azNote'));
const steamInfo = () => helpBox(t('steamHowToTitle'), [
  `${t('sk1')} ${link('https://steamcommunity.com/dev/apikey')}`, t('sk2'), t('sk3'), `${t('sk4')} ${link('https://steamcommunity.com/my/edit/settings')}`,
], t('skNote'));

// ---------- pictures made by players (SteamGridDB, with the user's own free key) ----------
const pickPicture = safe(async (key, kind) => {
  toast(t('downloading'));
  const list = await gc.gridImages(key, kind);
  $('#toast').className = '';
  if (!list) return askGridKey(() => pickPicture(key, kind));
  popup(`<div class="box grid-box">
    <h3>${t(kind)} · ${esc(S.games.find((g) => g.key === key).name)}</h3>
    ${list.length ? `<div class="grid-pics" data-kind="${kind}">${list.map((x, i) => `<button data-pic="${esc(x.url)}"${i ? '' : ' autofocus'}><img src="${esc(x.thumb)}" alt="" loading="lazy"></button>`).join('')}</div>` : `<p class="muted">${t('gridNone')}</p>`}
    <div class="box-foot"><button class="link-btn" data-key-off>${t('gridKeyOff')}</button><button class="btn-glass" data-close>${t('close')}</button></div>
  </div>`, {
    onClick: safe(async (b, d) => {
      d.close();
      if (!b.dataset.pic) { await gc.gridKey(''); return toast(t('gridKeyGone')); }
      toast(t('downloading'));
      refresh(await gc.setImage(key, kind, b.dataset.pic));
      toast(t('updated'));
    }),
  });
});
function askGridKey(then) {
  const d = helpBox(t('gridTitle'), [
    `${t('gk1')} ${link('https://www.steamgriddb.com/profile/preferences')}`, t('gk2'),
    `${t('gk3')}<form class="p-actions"><input id="grid-key" spellcheck="false" autocomplete="off" autofocus><button class="btn-play">${t('connect')}</button></form>`,
  ], t('gkNote'));
  $('form', d).onsubmit = safe(async (e) => {
    e.preventDefault();
    e.stopPropagation();
    await gc.gridKey($('#grid-key', d).value);
    d.close();
    then();
  });
}

// ---------- image viewer ----------
// Navigation is limited to the clicked image's list: all images without a filter, otherwise that game's
function lightbox(file) {
  const folder = S.nav === 'shots' && !S.shotFilter && !S.detail ? null : (S.shots || []).find((g) => g.files.some((f) => f.path === file))?.folder;
  const scope = () => (S.shots || []).filter((g) => !folder || g.folder === folder).flatMap((g) => g.files);
  let all = scope();
  let i = Math.max(0, all.findIndex((f) => f.path === file));
  if (!all.length) return;
  const d = popup('', {
    cls: 'lightbox',
    onClick: async (b) => {
      const v = b.dataset.lb;
      if (v === 'reveal') safe(gc.revealShot)(all[i].path);
      else if (v === 'copy') copyShot(all[i].path);
      else if (v === 'del') {
        if (!await deleteShot(all[i].path)) return;
        all = scope(); // list re-read, the deleted one is gone
        if (!all.length) return d.close();
        i = Math.min(i, all.length - 1);
        draw();
      } else step(+v);
    },
  });
  const draw = () => {
    d.innerHTML = `<img src="${esc(all[i].url)}" alt="">
      <div class="lb-bar"><span>${i + 1} / ${all.length}</span>
        <button class="btn-glass" data-lb="copy">${icon('copy')}${t('copy')}</button>
        <button class="btn-glass danger" data-lb="del">${icon('trash')}${t('delete')}</button>
        <button class="btn-glass" data-lb="reveal">${icon('folder')}${t('showInFolder')}</button>
        <button class="btn-glass" data-close>${icon('close')}${t('close')}</button></div>
      ${all.length > 1 ? `<button class="hero-nav prev" data-lb="-1">${icon('left')}</button><button class="hero-nav next" data-lb="1">${icon('right')}</button>` : ''}`;
    d.focus(); // the button that had the focus was replaced; without this the keys would stop working
  };
  const step = (by) => { i = (i + by + all.length) % all.length; draw(); };
  d.tabIndex = -1;
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'ArrowLeft') step(-1);
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'Delete') $('[data-lb=del]', d).click();
    if (e.ctrlKey && e.key.toLowerCase() === 'c') copyShot(all[i].path);
  });
  draw();
}

// ---------- emulator form ----------
function emuForm(emu = {}) {
  const e = { args: '"{rom}"', exts: [], system: '', ...emu };
  const read = () => {
    const f = new FormData($('form', d));
    Object.assign(e, { name: f.get('name'), system: f.get('system'), args: f.get('args'), exts: f.get('exts').split(',').map((x) => x.trim()).filter(Boolean) });
  };
  const draw = () => {
    d.innerHTML = `<form class="box emu-form">
      <h3>${t(emu.id ? 'editEmu' : 'addEmu')}</h3>
      <label>${t('emuExe')}<span class="launch-box"><code title="${esc(e.exe || '')}">${esc(e.exe || '—')}</code><button type="button" class="btn-glass" data-f="exe">${t('choose')}</button></span></label>
      <label>${t('displayName')}<input name="name" value="${esc(e.name || '')}"></label>
      <label>${t('romDir')}<span class="launch-box"><code title="${esc(e.romDir || '')}">${esc(e.romDir || '—')}</code><button type="button" class="btn-glass" data-f="rom">${t('choose')}</button></span></label>
      <label>${t('system')}<select name="system"><option value="">${t('none')}</option>${S.cfg.systems.map((x) => `<option${x === e.system ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></label>
      <label>${t('args')}<input name="args" value="${esc(e.args)}" spellcheck="false"><small>${esc(t('argsHint'))}</small></label>
      <label>${t('exts')}<input name="exts" value="${esc(e.exts.join(', '))}" spellcheck="false"></label>
      <div class="box-foot"><button type="button" class="btn-glass" data-close>${t('cancel')}</button><button class="btn-play">${t('save')}</button></div>
    </form>`;
  };
  const d = popup('', {
    onClick: async (b) => {
      if (!b.dataset.f) return;
      read();
      if (b.dataset.f === 'exe') {
        const p = await gc.pickEmuExe();
        if (p) Object.assign(e, emu.id ? { exe: p.exe } : p); // fill in presets for a new emulator
      }
      if (b.dataset.f === 'rom') { const dir = await gc.pickFolder(); if (dir) e.romDir = dir; }
      draw();
    },
  });
  d.closedBy = 'closerequest'; // Esc closes it, a click beside it doesn't: the form may be half filled in
  d.addEventListener('submit', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    read();
    safe(async () => {
      setGames(await gc.saveEmu(e));
      S.cfg = await gc.getConfig();
      d.close();
      toast(t('saved'));
      render();
    })();
  });
  draw();
}

// ---------- events ----------
// Answers and update events can overtake each other: the higher number is the newer one, an older one must not replace it
const upsert = (g) => { if (!g) return; const i = S.games.findIndex((x) => x.key === g.key); if (i < 0) S.games.push(g); else if (g.seq > S.games[i].seq) S.games[i] = g; };
function setGames(list) {
  const last = list.at(-1)?.seq ?? S.seq;
  if (last < S.seq) return;
  S.seq = last;
  const have = new Map(S.games.map((g) => [g.key, g]));
  S.games = list.map((g) => (have.get(g.key)?.seq > g.seq ? have.get(g.key) : g));
}
const refresh = (g) => { upsert(g); render(); };
let scrollMemo = 0;
const act = {
  open: (key, el) => {
    scrollMemo = view.scrollTop;
    S.opened = key;
    document.querySelectorAll('.card').forEach((c) => c.style.removeProperty('view-transition-name')); // the name must be unique
    el?.style.setProperty('view-transition-name', 'banner'); // card -> banner grow transition
    if (S.games.find((x) => x.key === key)?.source === 'steam') loadAch(key);
    go(() => { S.detail = key; S.editing = false; S.steamResults = null; S.steamQ = null; render(); view.scrollTop = 0; focusPage(); });
  },
  back: () => go(() => { S.detail = null; S.editing = false; render(); view.scrollTop = scrollMemo; focusPage(); }),
  play: safe(async (key) => {
    const g = S.games.find((x) => x.key === key);
    toast(t('starting', g.name));
    refresh(await gc.launch(key));
  }),
  fav: safe(async (key) => {
    const g = S.games.find((x) => x.key === key);
    refresh(await gc.update(key, { favorite: !g.favorite }));
  }),
  feature: (i) => { S.featured = i; restartRotation(); go(render, 'hero'); },
};

const useConfig = (cfg) => { S.cfg = cfg; lang = cfg.lang || 'tr'; applyTheme(); applyStatic(); };
async function saveConfig(patch) {
  const old = S.cfg;
  useConfig({ ...old, ...patch });
  if (lang !== old.lang) S.genre = ''; // genres will arrive in the new language
  try { setGames(await gc.setConfig(S.cfg)); } catch (e) { useConfig(old); toast(errorText(e), true); } // e.g. the key belongs to another program
  render();
}

const importData = safe(async () => {
  if (!await confirmBox(t('importAsk'), t('choose'))) return;
  const r = await gc.importData();
  if (!r) return;
  useConfig(r.config);
  setGames(r.games);
  render();
  if (r.check.length) toast(t('importCheck', r.check.join(', ')), true, 12000); else toast(t('imported', r.count), false, 5000);
});

// Games without a platform: picked in a file dialog or dropped on the window
const addGames = safe(async (files) => {
  const r = await gc.addGames(files);
  setGames(r.games);
  render();
  if (r.added.length) toast(t('added', r.added.map((k) => S.games.find((g) => g.key === k).name).join(', ')));
  else if (r.already) toast(t('alreadyThere'));
  else if (r.gone) toast(t('linkGone'), true);
  else if (files) toast(t('cantAdd'), true); // dropped something that is not a program
  if (r.added.length === 1) act.open(r.added[0]); // its picture or Steam match may need a hand
});

// Hotkey capture: e.code is used so it's keyboard-layout independent
function accelerator(e) {
  const c = e.code;
  const key = (c.match(/^Key([A-Z])$/) || c.match(/^Digit(\d)$/) || c.match(/^(F\d{1,2})$/) || [])[1]
    || { Space: 'Space', PrintScreen: 'PrintScreen', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Pause: 'Pause', ScrollLock: 'Scrolllock', Backquote: '`' }[c];
  if (!key) return null;
  return [e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift', key].filter(Boolean).join('+');
}
document.addEventListener('keydown', (e) => {
  if (!S.capturing) return;
  e.preventDefault();
  e.stopPropagation();
  if (e.key === 'Escape') { S.capturing = null; return render(); }
  const acc = accelerator(e);
  if (!acc) return; // only Ctrl/Shift/Alt pressed, wait for the real key
  if (/^(Shift\+)?([A-Z\d`]|Space)$/.test(acc)) return toast(t('needCtrl'), true); // the key belongs to Ludora everywhere: nobody could type that letter any more
  const name = S.capturing;
  S.capturing = null;
  saveConfig({ [name]: acc });
}, true);

document.addEventListener('click', async (e) => {
  const el = e.target.closest('button, [data-open], [data-owned], [data-emu-filter]');
  if (!el) return;
  const d = el.dataset;
  if (d.play) { e.stopPropagation(); return act.play(d.play); }
  if (d.fav) { e.stopPropagation(); return act.fav(d.fav); }
  if (d.install) return steamGo(d.install, true);
  if (d.steamPage) return steamGo(d.steamPage);
  if (d.ownHide) return hideOwned(d.ownHide);
  if (d.owned) return ownedGame(d.owned);
  if (d.shot) return lightbox(d.shot);
  if ('random' in d) return randomPick();
  if ('addGame' in d) return addGames();
  if (d.more) { const r = el.getBoundingClientRect(); return gameMenu(d.more, r.left, r.bottom + 6); }
  if (d.status && d.key) { const g = S.games.find((x) => x.key === d.key); return refresh(await safe(gc.update)(d.key, { status: g.status === d.status ? '' : d.status })); }
  if (d.removeAdded) {
    const list = await safe(gc.removeAdded)(d.removeAdded);
    if (!list) return;
    setGames(list);
    if (S.detail === d.removeAdded) S.detail = null;
    toast(t('removedAdded'));
    return render();
  }
  if ('openData' in d) return safe(gc.openData)();
  if ('export' in d) { if (await safe(gc.exportData)()) toast(t('exported')); return; }
  if ('import' in d) return importData();
  if (d.cols) { S.cols = +d.cols; try { localStorage.setItem('gridCols', d.cols); } catch { /* not remembering the preference is fine */ } return go(render, 'hero'); }
  if (d.colRm) { const g = S.games.find((x) => x.key === S.detail); return setCollections(g.key, g.collections.filter((c) => c !== d.colRm)); }
  if (d.shotCopy) return copyShot(d.shotCopy);
  if (d.shotDel) return deleteShot(d.shotDel);
  if (d.shotFilter !== undefined) return go(() => { S.shotFilter = d.shotFilter || null; render(); });
  if (d.shotGoto) return go(() => { S.nav = 'shots'; S.detail = null; S.shotFilter = d.shotGoto; render(); view.scrollTop = 0; });
  if ('remoteReset' in d) { S.remote = await safe(gc.resetRemote)() || S.remote; toast(t('phoneResetDone')); return render(); }
  if ('steamInfo' in d) return steamInfo();
  if ('xboxInfo' in d) return xboxInfo();
  if ('shotOpen' in d) return safe(gc.revealShot)(null);
  if ('shotDir' in d) { S.cfg = await gc.pickShotDir(); S.shots = null; loadShots(); return; }
  if (d.hotkey) { S.capturing = d.hotkey; return render(); }
  if ('hotkeyOff' in d) return saveConfig({ openKey: '' });
  if (d.connect) {
    const n = await safe(gc.connect)(d.connect, { clientId: $('#xbox-client')?.value, key: $('#steam-key')?.value });
    if (n) { S.accounts = n; toast(t('connected')); setGames(await gc.getLibrary()); render(); }
    return;
  }
  if (d.disconnect) { S.accounts = await safe(gc.disconnect)(d.disconnect) || S.accounts; return render(); }
  if ('sync' in d) { toast(t('downloading')); S.accounts = await safe(gc.syncAccounts)() || S.accounts; return render(); }
  if ('emuAdd' in d) return emuForm();
  if (d.emuEdit) { e.stopPropagation(); return emuForm(S.cfg.emulators.find((x) => x.id === d.emuEdit)); }
  if (d.emuOpen) { e.stopPropagation(); return safe(gc.openEmu)(d.emuOpen); }
  if (d.emuRm) {
    e.stopPropagation();
    const list = await safe(gc.removeEmu)(d.emuRm);
    if (list) setGames(list);
    S.cfg = await gc.getConfig();
    S.emuFilter = null;
    return render();
  }
  if (d.emuFilter) return go(() => { S.emuFilter = S.emuFilter === d.emuFilter ? null : d.emuFilter; render(); });
  if (d.step) return act.feature(S.featured + +d.step);
  if (d.open) return act.open(d.open, el.classList.contains('card') ? el : null);
  if ('back' in d) return act.back();
  if (d.lang) return go(() => saveConfig({ lang: d.lang }));
  if (d.accent) return saveConfig({ accent: d.accent });
  if (d.nav) {
    if (d.nav === 'platforms') S.accounts = null; // fresh account status every time the page opens
    if (d.nav === 'owned') loadOwned();
    if (d.nav === 'stats') loadYear();
    return go(() => { S.nav = d.nav; S.detail = null; S.genre = ''; S.publisher = ''; S.status = ''; S.collection = ''; S.allGenres = false; render(); view.scrollTop = 0; });
  }
  if (d.feature) return act.feature(+d.feature);
  if (d.genre !== undefined) return go(() => { S.genre = d.genre; render(); });
  if ('moreGenres' in d) { S.allGenres = !S.allGenres; return fitGenres(); }
  if (d.folder) return safe(gc.openFolder)(d.folder);
  if (d.steamShow) return safe(gc.showInSteam)(d.steamShow);
  if (d.platformOpen) return safe(gc.openPlatform)(d.platformOpen);
  if ('edit' in d) { S.editing = !S.editing; render(); if (S.editing) $('#edit').scrollIntoView({ behavior: 'smooth' }); return; }
  const key = S.detail;
  if ('launchPick' in d) return refresh(await safe(gc.setLaunch)(key, false));
  if ('launchReset' in d) return refresh(await safe(gc.setLaunch)(key, true));
  if ('steamSearch' in d) return steamSearch();
  if (d.steamPick || 'steamReset' in d) {
    toast(t('downloading'));
    const g = await safe(gc.setSteamId)(key, d.steamPick || null);
    if (g) { S.steamResults = null; S.steamQ = null; refresh(g); toast(t('updated')); }
    return;
  }
  if (d.img) return refresh(await safe(gc.setImage)(key, d.img));
  if (d.imgUrl) {
    const url = await ask(t('imgUrl'));
    if (url) refresh(await safe(gc.setImage)(key, d.imgUrl, url));
    return;
  }
  if (d.imgGrid) return pickPicture(key, d.imgGrid);
  if (d.imgReset) return refresh(await safe(gc.setImage)(key, d.imgReset, null));
  if ('refetch' in d) { toast(t('downloading')); const g = await safe(gc.refetch)(key); if (g) { refresh(g); toast(t('updated')); } return; }
  if (d.uninstall) {
    const g = S.games.find((x) => x.key === d.uninstall);
    if (!await confirmBox(t('confirmUninstall', g.name, srcName(g)), t('uninstall'))) return;
    const how = await safe(gc.uninstall)(g.key);
    if (how) toast(t(`un_${how}`), false, how === 'epic' ? 9000 : 4500);
    return;
  }
  if (d.hide) {
    const g = S.games.find((x) => x.key === d.hide);
    const n = await safe(gc.update)(d.hide, { hidden: !g.hidden });
    if (n) { refresh(n); toast(n.hidden ? t('hidden') : t('shown')); }
    return;
  }
  if ('folderAdd' in d) { const f = await gc.pickFolder(); if (f) saveConfig({ folders: [...S.cfg.folders, f] }); return; }
  if (d.folderRm) return saveConfig({ folders: S.cfg.folders.filter((_, i) => i !== +d.folderRm) });
});

const steamSearch = safe(async () => {
  S.steamQ = $('#steam-q').value;
  S.steamResults = await gc.searchSteam(S.steamQ);
  render();
  $('#steam-q')?.focus();
});

document.addEventListener('keydown', (e) => {
  // preventDefault: otherwise the same key press would also press the first button of the page or box that opens
  if (e.key === 'Enter' && e.target.id === 'search' && e.target.value.trim()) { e.preventDefault(); runSearch(); $('.card', view)?.click(); return; }
  // Enter in the search box searches instead of saving the form
  if (e.key === 'Enter' && e.target.id === 'steam-q') { e.preventDefault(); return steamSearch(); }
  if (e.key === 'Enter' && e.target.id === 'col-new') {
    e.preventDefault();
    const v = e.target.value.trim();
    const g = S.games.find((x) => x.key === S.detail);
    e.target.value = '';
    if (v && g) setCollections(g.key, [...g.collections, v]);
    return;
  }
  if (e.key === 'Enter' && e.target.matches?.('div[tabindex]')) { e.preventDefault(); e.target.click(); } // cards, banner, emulators
  if (e.key === 'Escape' && S.detail && !topLayer() && !e.target.closest?.('input, textarea, select')) act.back();
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#search').focus(); $('#search').select(); }
});

document.addEventListener('contextmenu', (e) => {
  const id = e.target.closest?.('[data-owned]')?.dataset.owned;
  const key = e.target.closest?.('[data-open]')?.dataset.open || (e.target.closest?.('.d-hero') && S.detail);
  if (!(id || key) || topLayer()) return;
  e.preventDefault();
  if (id) ownedMenu(id, e.clientX, e.clientY); else gameMenu(key, e.clientX, e.clientY);
});

// A program or shortcut dropped on the window is added to the library; a picture dropped on a game's page becomes its artwork
const dropsImage = (e) => S.detail && [...e.dataTransfer.items].every((x) => x.type.startsWith('image/'));
const dropHint = (text) => { $('#drop').hidden = !text; $('#drop span').textContent = text || ''; };
document.addEventListener('dragover', (e) => {
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  dropHint(t(dropsImage(e) ? 'dropImage' : 'dropGame'));
});
document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) dropHint(); });
document.addEventListener('drop', safe(async (e) => {
  dropHint();
  if (!e.dataTransfer.files.length) return;
  e.preventDefault();
  if (!dropsImage(e)) return addGames([...e.dataTransfer.files]);
  const file = e.dataTransfer.files[0];
  let kind = e.target.closest('[data-slot]')?.dataset.slot;
  if (!kind) { const im = await createImageBitmap(file); kind = im.width > im.height ? 'hero' : 'cover'; } // wide: banner, tall: cover
  refresh(await gc.dropImage(S.detail, kind, file));
  toast(t('updated'));
}));

// live preview while dragging the color picker, save on release
document.addEventListener('input', (e) => {
  if (e.target.id === 'accent-custom') document.documentElement.style.setProperty('--accent', e.target.value);
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'f-pub') go(() => { S.publisher = e.target.value; render(); });
  if (e.target.id === 'f-sort') go(() => { S.sort = e.target.value; render(); });
  if (e.target.id === 'f-status') go(() => { S.status = e.target.value; render(); });
  if (e.target.id === 'f-col') go(() => { S.collection = e.target.value; render(); });
  if (e.target.id === 'd-status') safe(async () => refresh(await gc.update(S.detail, { status: e.target.value })))();
  if (e.target.id === 'accent-custom') saveConfig({ accent: e.target.value });
  if (e.target.dataset.setting) saveConfig({ [e.target.dataset.setting]: e.target.checked });
  if (e.target.id === 'remote-on') safe(async () => { S.remote = await gc.setRemote(e.target.checked); render(); })();
  if (e.target.dataset.platform) {
    const off = [...document.querySelectorAll('[data-platform]')].filter((x) => !x.checked).map((x) => x.dataset.platform);
    saveConfig({ off });
  }
});

document.addEventListener('submit', safe(async (e) => {
  if (e.target.id !== 'edit') return;
  e.preventDefault();
  const g = await gc.update(S.detail, { name: new FormData(e.target).get('name') });
  S.editing = false;
  refresh(g);
  toast(t('saved'));
}));

let searchT;
function runSearch() {
  clearTimeout(searchT);
  S.q = $('#search').value;
  S.detail = null;
  if (!['all', 'fav', 'recent', 'hidden', 'owned'].includes(S.nav)) S.nav = 'all';
  render();
}
$('#search').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(runSearch, 120); });
// The user's own key, from anywhere in Windows: type a name, Enter opens the first game, Enter again plays it
gc.onSearch(() => { if (!topLayer()) { $('#search').focus(); $('#search').select(); } });

$('#rescan').addEventListener('click', safe(async () => {
  setGames(await gc.scan());
  render();
  toast(t('found', S.games.length));
}));

// refresh the screen as info arrives / games get installed
let renderT;
const quietRender = () => { clearTimeout(renderT); renderT = setTimeout(render, 250); };
gc.onUpdated((g) => {
  if (g.key === S.detail && g.source === 'steam' && !g.running && S.games.find((x) => x.key === g.key)?.running) setTimeout(loadAch, 5000, g.key); // just closed: Steam writes the new achievements
  upsert(g);
  quietRender();
});
gc.onSaveFailed((why) => toast(t('saveFailed', why), true, 10000));
// Short, soft shutter sound (~0.12 s): two light clicks, generated with Web Audio, no sound file needed
let audioCtx;
function shutterSound() {
  try {
    audioCtx ||= new AudioContext();
    const ctx = audioCtx;
    ctx.resume();
    const len = Math.floor(ctx.sampleRate * 0.045);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; // quickly fading noise
    [[0, 3200, 0.16], [0.07, 2300, 0.1]].forEach(([at, freq, vol]) => {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.value = freq;
      f.Q.value = 1.1;
      const g = ctx.createGain();
      g.gain.value = vol;
      src.connect(f).connect(g).connect(ctx.destination);
      src.start(ctx.currentTime + at);
    });
  } catch { /* if sound can't play, stay silent */ }
}
gc.onShot(() => { shutterSound(); loadShots(); });
// ---------- updates ----------
// A new version on GitHub shows a small badge next to the language switch; clicking it opens the release notes
// and an "Update now" button that downloads the installer and restarts Ludora on the new version.
let pendingUpdate = null;
function showUpdate(u) {
  pendingUpdate = u;
  const pill = $('#update-pill');
  pill.hidden = !u;
  if (u) { pill.innerHTML = icon('up') + esc(t('updateBadge', u.version)); pill.title = t('updateTitle', u.version); }
}
// release notes are Markdown; show them as plain text
const plainNotes = (md) => md.replace(/^#+\s*/gm, '').replace(/\*\*|__|`/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
function updateModal() {
  const u = pendingUpdate;
  if (!u) return;
  const d = popup(`<div class="box update-box">
    <h3>${esc(t('updateTitle', u.version))}</h3>
    <p class="muted">${esc(t('updateCurrent', S.cfg.appVersion))}</p>
    <div class="notes">${esc(plainNotes(u.notes)).replace(/\n/g, '<br>')}</div>
    <div class="progress" hidden><span></span></div>
    <p class="muted">${esc(t('updateHint'))}</p>
    <div class="box-foot"><button class="btn-glass" data-close>${t('later')}</button><button class="btn-play" data-u="install" autofocus>${t('updateNow')}</button></div>
  </div>`, {
    onClick: async (b) => {
      const busy = (on, label) => { d.closedBy = on ? 'none' : 'any'; b.disabled = on; $('[data-close]', d).disabled = on; $('.progress', d).hidden = !on; b.textContent = t(label); };
      busy(true, 'downloading');
      try { await gc.installUpdate(); b.textContent = t('installing'); } catch (e) { busy(false, 'updateNow'); toast(errorText(e), true); }
    },
  });
}
gc.onUpdate(showUpdate);
gc.onUpdateProgress((p) => {
  const bar = document.querySelector('.update-box .progress span');
  if (bar) bar.style.width = `${Math.round(p * 100)}%`;
});
$('#update-pill').addEventListener('click', updateModal);

gc.onChanged((list) => {
  const have = new Set(S.games.map((g) => g.key));
  const added = list.filter((g) => g.source !== 'emu' && !have.has(g.key));
  setGames(list);
  if (S.loaded && added.length && !added.some((g) => g.added)) toast(t('newGame', added.map((g) => g.name).join(', ')));
  if (S.nav === 'owned') loadOwned(); // e.g. it was just installed
  quietRender();
});
addEventListener('focus', () => { if (S.nav === 'owned') loadOwned(); }); // back from Steam

let rotT;
function restartRotation() {
  clearInterval(rotT);
  rotT = setInterval(() => {
    if (S.detail || S.nav !== 'all' || S.q || $('.hero-row:is(:hover, :focus-within)') || document.hidden || topLayer()) return;
    S.featured++;
    go(render, 'hero');
  }, 9000);
}

safe(async () => {
  useConfig(await gc.getConfig());
  render();
  if (S.cfg.restored) toast(t('restored', new Date(S.cfg.restored).toLocaleDateString(locale())), true, 10000);
  try { setGames(await gc.getLibrary()); } finally { S.loaded = true; render(); }
  restartRotation();
  loadShots(); // for the screenshot strip on game pages
  loadAccounts(); // is Steam on this PC?
  showUpdate(await gc.getUpdate());
})();
