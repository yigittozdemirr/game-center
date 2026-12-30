// Using Ludora without a mouse: arrow keys, F11 and gamepads
'use strict';

// Everything the focus can move to. A card's small buttons are left out: Enter opens the card, the menu has the rest.
const TARGETS = '.card, .hero, .emu-card, a[href], select, input:not([type=color]), button:not(:disabled, .card button, .hero button, .dots button)';
let byKeys = false; // used with the keyboard or a gamepad right now, not with the mouse
document.addEventListener('pointerdown', () => { byKeys = false; }, true);
document.addEventListener('keydown', () => { byKeys = true; }, true);

function focusOn(el) {
  if (!el) return;
  byKeys = true;
  el.focus({ preventScroll: true, focusVisible: true });
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}
// Where the focus goes on a page that was just opened: the play button, the card we came from, or the first card in sight
function firstTarget() {
  const back = S.opened && !S.detail && $(`.card[data-open="${CSS.escape(S.opened)}"]`, view);
  const inSight = (el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight; };
  return $('.btn-play.big:not(:disabled)', view) || (back && inSight(back) && back)
    || [...view.querySelectorAll('.card')].find(inSight) || [...view.querySelectorAll(TARGETS)].find((el) => el.checkVisibility());
}
const focusPage = () => { if (byKeys) focusOn(firstTarget()); };

// Moves the focus to the nearest target in a direction (dx, dy: -1, 0 or 1)
function moveFocus(dx, dy) {
  const front = topLayer();
  const from = document.activeElement;
  const list = [...(front || document).querySelectorAll(TARGETS)].filter((el) => el.checkVisibility());
  if (!list.includes(from)) return focusOn(front ? list[0] : firstTarget());
  const a = from.getBoundingClientRect();
  const gap = (a1, a2, b1, b2) => Math.max(0, b1 - a2, a1 - b2); // 0 if they overlap
  const inSidebar = (el) => !!el.closest('.sidebar');
  let best = null;
  let least = Infinity;
  for (const el of list) {
    if (el === from || (dy && inSidebar(el) !== inSidebar(from))) continue; // up and down stay in the menu or in the page
    const b = el.getBoundingClientRect();
    const ahead = dx > 0 ? b.left - a.right : dx ? a.left - b.right : dy > 0 ? b.top - a.bottom : a.top - b.bottom;
    const aside = dx ? gap(a.top, a.bottom, b.top, b.bottom) : gap(a.left, a.right, b.left, b.right);
    if (ahead < -8 || (dx && aside > 60)) continue; // not in that direction, or on another row
    const off = dx ? Math.abs(b.top - a.top) : Math.abs(b.left - a.left); // only decides between equally near ones
    const cost = Math.max(0, ahead) + aside * 3 + off / 100;
    if (cost < least) { least = cost; best = el; }
  }
  if (!best && dx > 0 && inSidebar(from)) best = firstTarget();
  focusOn(best);
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'F11') { e.preventDefault(); gc.fullscreen(); return; }
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (!dir || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
  // text fields and lists use these keys themselves (up/down leave a text field, unless it offers suggestions)
  if (e.target.matches?.('select, [list]') || (dir[0] && e.target.matches?.('input:not([type=checkbox])'))) return;
  e.preventDefault();
  moveFocus(...dir);
});
$('#fullscreen').addEventListener('click', () => gc.fullscreen());
gc.onFullscreen((on) => document.documentElement.classList.toggle('full', on));

// ---------- gamepad ----------
// Read only while Ludora is the active window, so a running game's input does nothing here.
const pad = () => (document.hasFocus() ? navigator.getGamepads().find((p) => p?.connected) : null);
const held = new Map(); // pressed button -> when it repeats
let lastFrame = 0; // 0: not reading

const gameHere = () => document.activeElement.closest('[data-open]')?.dataset.open || S.detail;
const section = (by) => {
  const list = [...document.querySelectorAll('.sidebar [data-nav]:not([hidden])')];
  list[(list.findIndex((b) => b.dataset.nav === S.nav) + by + list.length) % list.length].click();
};
function press() {
  const el = document.activeElement;
  if (el === document.body) return focusOn(firstTarget());
  byKeys = true;
  if (el.nodeName !== 'SELECT') return el.click();
  el.selectedIndex = (el.selectedIndex + 1) % el.length; // an open list can't be used with a gamepad: go to the next choice
  el.dispatchEvent(new Event('change', { bubbles: true }));
}
function goBack() {
  const front = topLayer();
  byKeys = true;
  if (front?.nodeName === 'DIALOG') { if (front.closedBy !== 'none') front.close(); } else if (front) front.hidePopover(); else if (S.detail) act.back();
}
function direction(dx, dy) {
  const step = dx && topLayer()?.querySelector(`[data-lb="${dx}"]`); // screenshot viewer: previous/next
  if (step) step.click(); else moveFocus(dx, dy);
}
// Buttons of the standard layout: A B X Y, LB RB, Start, D-pad (the left stick counts as the D-pad)
const PAD = {
  0: press,
  1: goBack,
  2: () => { if (!topLayer() && gameHere()) act.play(gameHere()); },
  3: () => { if (!topLayer() && gameHere()) act.fav(gameHere()); },
  4: () => { if (!topLayer()) section(-1); },
  5: () => { if (!topLayer()) section(1); },
  9: () => {
    const el = document.activeElement;
    const id = el.closest('[data-owned]')?.dataset.owned;
    if (topLayer() || !(id || gameHere())) return;
    const r = el.getBoundingClientRect();
    (id ? ownedMenu : gameMenu)(id || gameHere(), r.left + r.width / 2, r.top + r.height / 2);
  },
  12: () => direction(0, -1),
  13: () => direction(0, 1),
  14: () => direction(-1, 0),
  15: () => direction(1, 0),
};

function readPad(now) {
  const p = pad();
  if (!p) { lastFrame = 0; return; }
  const fresh = now - lastFrame > 1000; // just back from a game: what is still pressed was meant for the game
  lastFrame = now;
  requestAnimationFrame(readPad);
  const [x, y, , scroll = 0] = p.axes;
  const down = p.buttons.flatMap((b, i) => (b.pressed ? [i] : []));
  if (y < -0.6) down.push(12); else if (y > 0.6) down.push(13); else if (x < -0.6) down.push(14); else if (x > 0.6) down.push(15);
  if (Math.abs(scroll) > 0.2) view.scrollTop += scroll * 24;
  for (const b of held.keys()) if (!down.includes(b)) held.delete(b);
  for (const b of new Set(down)) {
    if (!held.has(b)) { held.set(b, fresh ? Infinity : now + 400); if (!fresh) PAD[b]?.(); } else if (b >= 12 && now >= held.get(b)) { held.set(b, now + 110); PAD[b]?.(); }
  }
}
const startPad = () => { if (!lastFrame && pad()) { lastFrame = 1; requestAnimationFrame(readPad); } };
addEventListener('gamepadconnected', startPad);
addEventListener('focus', startPad);
