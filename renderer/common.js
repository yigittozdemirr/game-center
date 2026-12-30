// Shared by the PC window and the phone page
'use strict';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// For searching: capitals, accents and the Turkish ı/İ don't matter. "omori" finds OMORI, "sehir" finds Şehir.
// (Turkish lowercase turns OMORI into "omorı", so games written in capitals couldn't be found.)
const fold = (s) => String(s ?? '').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/ı/g, 'i');

// Is this the whole name? Capitals, accents, punctuation and ™ don't matter.
const bareName = (s) => fold(String(s ?? '').replace(/[™®©]/g, '')).replace(/[^\p{L}\p{N}]/gu, '');
const sameName = (a, b) => bareName(a) !== '' && bareName(a) === bareName(b);

// One set of icons for both pages, drawn like the ones in the menu
const ICONS = {
  play: 'M7 4.5v15l12-7.5z',
  star: 'm12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  download: 'M11 3h2v8.6l2.8-2.8 1.4 1.4L12 15.4l-5.2-5.2 1.4-1.4 2.8 2.8V3ZM4 14h2v4h12v-4h2v6H4v-6Z',
  eye: 'M12 5c5 0 9 3.6 11 7-2 3.4-6 7-11 7S3 15.4 1 12c2-3.4 6-7 11-7Zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 2.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z',
  eyeOff: 'M3.3 2 22 20.7 20.7 22l-3.4-3.4A11 11 0 0 1 1 12a11.5 11.5 0 0 1 4.3-5.4L2 3.3zM12 5c5 0 9 3.6 11 7a12 12 0 0 1-3.2 4l-3.1-3.1A5 5 0 0 0 11.1 7L9 5.2A11 11 0 0 1 12 5Z',
  dice: 'M6 3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Zm2.2 3.7a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm7.6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3ZM12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm-3.8 3.8a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Zm7.6 0a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3Z',
  copy: 'M8 3h11a2 2 0 0 1 2 2v11h-2V5H8V3ZM5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm0 2v10h9V9H5Z',
  trash: 'M9 3h6l1 2h4v2H4V5h4l1-2ZM6 9h12l-1 12H7L6 9Zm4 2v8h1.5v-8H10Zm2.5 0v8H14v-8h-1.5Z',
  edit: 'M16.5 3 21 7.5 8.5 20H4v-4.5L16.5 3Zm0 2.8L6 16.3V18h1.7L18.2 7.5l-1.7-1.7Z',
  plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7V4Z',
  folder: 'M4 4h6l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm0 4v10h16V8H4Z',
  page: 'M6 2h8l5 5v15H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm0 2v16h11V8h-4V4H6Z',
  external: 'M5 4h6v2H6v12h12v-5h2v7H4V4h1Zm9 0h6v6h-2V7.4l-7.3 7.3-1.4-1.4L16.6 6H14V4Z',
  more: 'M5 10a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4Zm7 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z',
  close: 'm6.4 5 5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z',
  info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm0 2a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm-1 5h2v7h-2v-7Zm0-3h2v2h-2V7Z',
  trophy: 'M7 3h10v2h4v3a5 5 0 0 1-4.6 5A5 5 0 0 1 13 15.9V18h4v3H7v-3h4v-2.1A5 5 0 0 1 7.6 13 5 5 0 0 1 3 8V5h4V3ZM5 7v1a3 3 0 0 0 2 2.8V7H5Zm12 3.8A3 3 0 0 0 19 8V7h-2v3.8Z',
  up: 'm12 4 7 7-1.4 1.4L13 7.8V20h-2V7.8l-4.6 4.6L5 11z',
  down: 'm12 15.5-7-7L6.4 7l5.6 5.6L17.6 7 19 8.5z',
  left: 'M15.4 4.6 8 12l7.4 7.4-1.4 1.4L5.2 12l8.8-8.8z',
  right: 'm8.6 4.6 7.4 7.4-7.4 7.4 1.4 1.4 8.8-8.8L10 3.2z',
};
const icon = (name) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;

// Shows html inside el. If el already shows the same page (id), only what changed is touched: a background update
// must not wipe text being typed, close an open list, move the focus or load the pictures again.
function paint(el, html, id = '') {
  if (el.paintedId !== id) { el.paintedId = id; el.painted = html; el.innerHTML = html; return; }
  if (el.painted === html) return;
  el.painted = html;
  const t = document.createElement('template');
  t.innerHTML = html;
  patchChildren(el, t.content);
}

// Game cards are matched by game: one that only moved is moved, not rebuilt, and keeps the focus
const gameOf = (n) => n.dataset?.open || n.dataset?.owned;
function patchChildren(old, now) {
  const next = [...now.childNodes];
  const keys = new Set(next.map(gameOf).filter(Boolean));
  const cards = new Map();
  for (const c of [...old.children]) if (gameOf(c)) { if (keys.has(gameOf(c))) cards.set(gameOf(c), c); else c.remove(); }
  next.forEach((n, i) => {
    const cur = old.childNodes[i];
    const key = gameOf(n);
    if (key && cur && gameOf(cur) !== key) {
      const same = cards.get(key);
      if (!same || same.nodeName !== n.nodeName) { old.insertBefore(n, cur); return; }
      (old.moveBefore || old.insertBefore).call(old, same, cur);
      patch(same, n);
    } else if (cur) patch(cur, n); else old.append(n);
  });
  while (old.childNodes.length > next.length) old.lastChild.remove();
}

function patch(old, now) {
  if (old.isEqualNode(now)) { syncField(old, now); return; }
  if (old.nodeType !== now.nodeType || old.nodeName !== now.nodeName || gameOf(old) !== gameOf(now)) { old.replaceWith(now); return; }
  if (old.nodeType !== Node.ELEMENT_NODE) { old.nodeValue = now.nodeValue; return; }
  const value = old.getAttribute('value');
  for (const { name } of [...old.attributes]) if (!now.hasAttribute(name)) old.removeAttribute(name);
  for (const { name, value: v } of now.attributes) if (old.getAttribute(name) !== v) old.setAttribute(name, v);
  patchChildren(old, now);
  if (old.nodeName === 'INPUT' && old.type !== 'checkbox' && old.getAttribute('value') !== value && old !== document.activeElement) old.value = old.getAttribute('value') ?? '';
  syncField(old, now);
}

// What a list or checkbox shows is separate from its HTML. Leave a list alone while the user is in it.
function syncField(old, now) {
  if (old.nodeType !== Node.ELEMENT_NODE) return;
  if (old.nodeName === 'SELECT' && old !== document.activeElement && old.value !== now.value) old.value = now.value;
  if (old.type === 'checkbox') old.checked = now.hasAttribute('checked');
}

if (typeof module !== 'undefined') module.exports = { esc, fold, sameName, ICONS };
