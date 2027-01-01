const {
  app, BrowserWindow, ipcMain, shell, dialog, nativeImage, nativeTheme, globalShortcut, desktopCapturer, screen, clipboard, ClipboardItem, Tray, Menu, protocol,
} = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const util = require('util');
const { pathToFileURL } = require('url');
const { spawn } = require('child_process');
const { Worker } = require('worker_threads');
const qrcode = require('qrcode-generator');
const disk = require('./store');
const scanner = require('./scanner');
const md = require('./metadata');
const { licensedApps } = require('./licences');
const tracker = require('./tracker');
const emus = require('./emulators');
const accounts = require('./accounts');
const remote = require('./remote');
const updater = require('./updater');
const migrate = require('./migrate');

if (process.env.LUDORA_DATA_DIR) app.setPath('userData', process.env.LUDORA_DATA_DIR); // another data folder, so tests never touch the real library
// A second start only brings the running window to the front; it must not touch the library
if (!app.requestSingleInstanceLock()) { app.exit(0); return; }

// The app used to be called GameCenter: bring its library, settings and screenshots along once.
// If a folder is in use, keep using the old one this time and try again on the next start.
function moveOld(from, to) {
  try { if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to); } catch { return from; }
  return to;
}
const OLD_DATA = path.join(app.getPath('appData'), 'gamecenter');
const fromGameCenter = migrate.copyData(OLD_DATA, app.getPath('userData')); // first start after the rename
// copy failed: use the old data this time instead of starting with an empty library, and try again next start
if (!fs.existsSync(path.join(app.getPath('userData'), 'library.json')) && fs.existsSync(path.join(OLD_DATA, 'library.json'))) app.setPath('userData', OLD_DATA);
const DATA = app.getPath('userData');
const CFG_FILE = path.join(DATA, 'config.json');
const LIB_FILE = path.join(DATA, 'library.json');
const ACC_FILE = path.join(DATA, 'accounts.bin');
const LOG_FILE = path.join(DATA, 'ludora.log');
const CACHE = path.join(DATA, 'images'); // not "cache": on Windows it collides with Chromium's own Cache folder and gets wiped
const ICON = ['icon.ico', 'icon.png'].map((f) => path.join(__dirname, '..', 'build', f)).find((f) => fs.existsSync(f));

// Problems are also written to ludora.log (only on this PC), so there is something to look at when a user reports one
try { if (fs.statSync(LOG_FILE).size > 300000) fs.renameSync(LOG_FILE, `${LOG_FILE}.old`); } catch { /* no log yet */ }
const consoleWarn = console.warn;
console.warn = (...a) => {
  consoleWarn(...a);
  try { fs.appendFileSync(LOG_FILE, `${new Date().toLocaleString('sv')} ${util.format(...a)}\n`); } catch { /* the log is optional */ }
};
// A dropped connection or a locked file somewhere must not take the whole app down
process.on('uncaughtException', (e) => console.warn('Unexpected error:', e.stack || e));
process.on('unhandledRejection', (e) => console.warn('Unexpected error:', e?.stack || e));

// folders: extra folders for games without a launcher; files: single games the user added; off: disabled platforms
const DEFAULTS = {
  folders: [], files: [], off: [], lang: null /* set from the system language on first run */, accent: '#e8293b', shotKey: 'F10', shotDir: '', emulators: [],
  openKey: '', // brings Ludora up with the search box ready, from anywhere; off until the user picks a key
  closeToTray: true, // keep running in the tray when the window is closed (for playtime tracking and F10)
  trayOnLaunch: true, // minimize to the tray when a game starts
  autostart: false, // start in the tray with Windows
  trayHintShown: false,
  checkUpdates: true, // look for new Ludora versions on GitHub
  online: true, // download game info and artwork (Steam, Wikipedia, libretro); can be turned off in Settings
  remote: false, // phone remote: web server on the home network (off until the user turns it on)
  remoteToken: '', // pairing secret in the QR code; a new one disconnects paired phones
  win: null, // where the window was: { x, y, width, height, max }
};
const loadedConfig = disk.load(CFG_FILE, {});
const loadedLibrary = disk.load(LIB_FILE, { games: {} });
if (loadedLibrary.restored) console.warn('library.json was unreadable, used the copy from', loadedLibrary.restored);
let config = { ...DEFAULTS, ...loadedConfig.data };
const store = loadedLibrary.data;
store.games ||= {};
store.platformStats ||= {}; // real playtimes from connected accounts: { key: { playtime, lastPlayed } }
store.hiddenSteam ||= []; // Steam numbers of games the user doesn't want to see among the ones that are not installed
let acc = {}; // connected accounts; can only be decrypted once the app is ready
let scanned = [];
let win;
let rev = Date.now(); // goes up with every change (and never repeats after a restart); phones only download the library again if it did
let seq = 0; // numbers what the window is told: answers and events can overtake each other, the higher number is newer

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
let saveWarned = false;
const saveFailed = (e) => {
  console.warn('Could not save:', e.message);
  if (!saveWarned) { saveWarned = true; send('save:failed', e.code || e.message); }
};
const cfg = disk.saver(CFG_FILE, () => config, saveFailed);
const library = disk.saver(LIB_FILE, () => store, saveFailed);
const save = (ms) => { rev++; library.soon(ms); };
const saveAccounts = () => accounts.saveAccounts(ACC_FILE, acc).catch((e) => console.warn('Could not save the accounts:', e.message));

const isAppId = (id) => /^\d{1,10}$/.test(String(id)); // Steam's number of a game
const entry = (key) => (store.games[key] ||= { custom: {}, images: {} });
const find = (key) => { const g = scanned.find((x) => x.key === key); if (!g) throw new Error('E_NOTFOUND'); return g; };
const dirOf = (key) => path.join(CACHE, key.replace(/[^\w.-]/g, (c) => (c.charCodeAt(0) < 128 ? '_' : c.codePointAt(0).toString(36))));
const customLaunch = (s) => (s.custom.launch && has(s.custom.launch) ? s.custom.launch : null);
const SHOTS = config.shotDir ? '' : moveOld(path.join(app.getPath('pictures'), 'GameCenter'), path.join(app.getPath('pictures'), 'Ludora'));
const shotRoot = () => config.shotDir || SHOTS || path.join(app.getPath('pictures'), 'Ludora');
const safeName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f™®©]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Desktop';

// Does the file exist? Remembered: asking the disk for every image on every update froze big libraries
const known = new Map();
function has(p) {
  if (!known.has(p)) known.set(p, fs.existsSync(p));
  return known.get(p);
}
const wrote = (p) => { known.set(p, true); return p; };

const imgPath = (s, k) => [s.custom?.images?.[k], s.images?.[k]].find((p) => p && has(p)) || null;
const nameOf = (g) => entry(g.key).custom?.name || g.name;
const lastPlayedOf = (g) => Math.max(entry(g.key).lastPlayed || 0, g.lastPlayed || 0, store.platformStats[g.key]?.lastPlayed || 0);
const isLaunching = (key) => !running.has(key) && (launching.get(key) || 0) > Date.now();

function view(g) {
  const s = entry(g.key);
  const m = s.meta || {};
  const c = s.custom || {};
  const ps = store.platformStats[g.key];
  const steam = g.source === 'steam';
  // Steam's server is only trusted while the account is connected and was reached lately; otherwise Steam's file is newer
  const live = steam && ps && acc.steamKey && Date.now() - (acc.steamApi?.synced || 0) < 864e5;
  const img = (k) => { const p = imgPath(s, k); return p ? `${pathToFileURL(p).href}?v=${s.rev || 0}` : null; };
  const tracked = Math.round((s.tracked || 0) / 60000);
  const name = nameOf(g);
  return {
    key: g.key,
    seq: ++seq,
    name,
    source: g.source,
    emuName: g.emuName,
    emuId: g.emuId,
    installDir: g.installDir || null,
    added: !!g.added, // added by hand: can be taken off the list again
    description: m.description || '',
    genres: m.source === 'wikipedia' ? md.steamGenres(m.genres || [], config.lang) : m.genres || [],
    publisher: m.publishers?.[0] || '',
    developer: m.developers?.[0] || '',
    releaseDate: m.releaseDate || '',
    steamAppId: c.steamAppId || g.steamAppId || m.steamAppId || '',
    steamTitle: m.steamAppId ? m.title : '', // title of the Steam page the info came from
    wikiUrl: m.source === 'wikipedia' ? m.wikiUrl : '',
    steamManual: !!c.steamAppId,
    favorite: !!s.favorite,
    hidden: !!s.hidden,
    status: s.status || '',
    collections: s.collections || [],
    // playtime source: Steam file > connected account (Xbox) > Ludora tracking.
    // Steam games use Steam's numbers only: Steam counts them even when started from a custom launch path.
    lastPlayed: lastPlayedOf(g),
    playtime: steam ? Math.max(g.playtime || 0, live ? ps.playtime : 0) : ps ? Math.max(ps.playtime, tracked) : tracked,
    playtime2wks: steam ? (live ? ps.playtime2wks : g.playtime2wks || 0) : tracker.minutesSince(s.days, Date.now() - 13 * 864e5),
    days: tracker.lastDays(s.days, 14), // minutes per day for the stats chart (Steam games too, so nothing is counted twice above)
    timeSource: steam ? (live ? 'steamOnline' : 'steam') : ps ? 'account' : 'tracked',
    running: running.has(g.key),
    launching: isLaunching(g.key),
    images: { hero: img('hero'), cover: img('cover'), logo: img('logo'), icon: img('icon') },
    colors: s.colors || null,
    loading: !s.meta && config.online,
    customLaunch: c.launch || null,
    defaultLaunch: g.source === 'emu' ? g.rom : g.launch,
    customName: c.name || '',
    customImages: Object.keys(c.images || {}),
    shotFolder: safeName(name),
  };
}

const MATCH = 2; // version of the name matching; older automatic matches that look wrong are made again once
// Info has to be fetched (again): never fetched, other language, a deleted image, a wrong match or a missing cover
function needsFetch(g) {
  const s = entry(g.key);
  const m = s.meta;
  if (!m) return true;
  return (m.lang && m.lang !== config.lang)
    || (!m.steamAppId && !m.wikiTried) // retry once for games marked "not found" before the Wikipedia fallback existed
    || Object.values(s.images || {}).some((p) => !has(p))
    || (config.online && m.steamAppId && (!s.images?.cover || s.smallCover) && Date.now() - (m.coverTried || 0) > 864e5) // no good cover yet: try again once a day
    || (config.online && !trustedMatch(g));
}
const trustedMatch = (g) => {
  const s = entry(g.key);
  return !s.meta?.steamAppId || !!g.steamAppId || !!s.custom.steamAppId || s.meta.match === MATCH || md.sameGame(g.name, s.meta.title || '');
};

// changed: only if the window doesn't already show it (a running game reports every few seconds)
const shown = new Map(); // key -> what the window was last told
function push(g, changed = false) {
  const v = view(g);
  const sig = JSON.stringify({ ...v, seq: 0 });
  if (changed && shown.get(g.key) === sig) return;
  shown.set(g.key, sig);
  rev++;
  send('game:updated', v);
}
function pushAll() {
  rev++;
  shown.clear();
  send('library:changed', scanned.map(view));
}

function recolor(s) {
  const c = s.custom || {};
  for (const p of [c.images?.hero, s.images?.hero, c.images?.cover, s.images?.cover, s.images?.icon]) {
    if (!p || !has(p)) continue;
    const im = nativeImage.createFromPath(p);
    if (im.isEmpty()) continue; // a format Electron can't read (WebP): use the next picture
    const small = im.resize({ width: 48 });
    const { width, height } = small.getSize();
    s.colors = md.palette(small.toBitmap(), width, height);
    return;
  }
}

const steamPath = scanner.findSteamPath();
let pausedUntil = 0; // Steam answers "too many requests" after about 200 games: asking on only makes the wait longer

async function enrich(g, force = false) {
  if (!needsFetch(g) && !force) return;
  const s = entry(g.key);
  const before = JSON.stringify([s.images, s.meta, s.colors]);
  const online = config.online || force; // offline mode: nothing is sent automatically, but the user can still ask for it
  for (const [k, p] of Object.entries(s.images)) if (!has(p)) delete s.images[k];
  if (!trustedMatch(g)) { s.images = s.images.icon ? { icon: s.images.icon } : {}; delete s.meta; } // pictures of the wrong game
  const dir = dirOf(g.key);
  const icon = path.join(g.source === 'emu' ? dirOf(`emu:${g.emuId}`) : dir, 'icon.png'); // ROMs share their emulator's icon
  if (g.iconPath && !s.images.icon) {
    try {
      if (g.source !== 'emu' || !has(icon)) {
        const ic = /\.ico$/i.test(g.iconPath) ? nativeImage.createFromPath(g.iconPath) : await app.getFileIcon(g.iconPath, { size: 'large' }); // for an .ico file Windows would give the icon of its file type
        if (ic.isEmpty()) throw new Error('no icon');
        fs.mkdirSync(path.dirname(icon), { recursive: true });
        fs.writeFileSync(wrote(icon), ic.toPNG());
      }
      s.images.icon = icon;
    } catch { known.delete(icon); /* no icon is fine */ }
  }
  // Steam keeps the artwork of its games on this PC: no download needed, and it works offline
  const local = g.steamAppId && !s.custom.steamAppId ? scanner.steamArt(await steamPath, g.steamAppId) : {};
  const take = (kind) => {
    if (!local[kind] || s.images[kind]) return;
    const file = path.join(dir, `${kind}${path.extname(local[kind])}`);
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(local[kind], file);
      s.images[kind] = wrote(file);
      if (kind === 'cover') s.smallCover = true;
    } catch { /* Steam is just replacing it */ }
  };
  take('hero');
  take('logo');
  if (online) {
    try {
      let meta = null;
      if (g.source === 'emu') {
        // ROMs aren't searched on Steam (they'd mix with PC versions); images come from the libretro archive
        for (const [kind, url] of Object.entries(emus.libretroUrls(g.system, g.rawName))) {
          const file = path.join(dir, `${kind}.png`);
          if (!s.images[kind] && await md.download(url, file).catch(() => false)) s.images[kind] = wrote(file);
        }
      } else {
        // manual match > the platform's own Steam ID > previous match > automatic search by name
        const id = s.custom.steamAppId || g.steamAppId || s.meta?.steamAppId || await md.findSteamId(g.name);
        if (id) {
          meta = await md.fetchSteamDetails(id, config.lang); // null: no longer in the store
          const got = await md.fetchSteamImages(id, dir, meta, { ...s.images, cover: s.smallCover ? undefined : s.images.cover }); // only missing images are downloaded
          Object.values(got).forEach(wrote);
          Object.assign(s.images, got);
          if (got.cover) delete s.smallCover;
        }
        if (meta) {
          meta.match = MATCH;
          if (!s.images.cover || s.smallCover) meta.coverTried = Date.now();
          // hide programs that came from Steam automatically (Wallpaper Engine etc.) once; the user can undo it in Hidden
          if (meta.isSoftware && !g.shortcut && s.hidden === undefined) s.hidden = true;
        }
      }
      // games not on Steam (Bloodborne port, Switch/PS2 games...): description, genres, publisher and cover from Wikipedia
      if (!meta) {
        meta = await md.fetchWikiDetails(g.name, config.lang) || { wikiTried: true }; // not found: don't ask again on every start
        if (meta.coverUrl && !s.images.cover) {
          const file = path.join(dir, `cover-wiki${path.extname(new URL(meta.coverUrl).pathname).toLowerCase() || '.jpg'}`);
          if (await md.download(meta.coverUrl, file, md.WIKI_HEADERS).catch(() => false)) {
            const im = nativeImage.createFromPath(wrote(file));
            const { width, height } = im.getSize();
            // wide: the article shows the game's logo, not its box. On a card only its middle letters would be seen
            if (width <= height * 1.2) s.images.cover = file; else if (im.toBitmap()[3] === 0) s.images.logo = file;
          }
        }
      }
      s.meta = meta;
    } catch (e) {
      if (/^429 /.test(e.message)) pausedUntil = Date.now() + 5 * 60000;
      console.warn('Could not fetch info:', g.name, e.message.replace(/https?:\S+/, '')); // old info stays, retried a few minutes later
    }
  }
  take('cover'); // small, so only if nothing better was found
  recolor(s);
  if (JSON.stringify([s.images, s.meta, s.colors]) === before) return;
  s.rev = Date.now();
  save();
  push(g);
}

let enriching = 0;
let lastEnrich = 0;
async function enrichAll(list) {
  const q = [...list];
  enriching++;
  const work = async () => {
    while (q.length && Date.now() > pausedUntil) {
      const g = q.shift();
      await enrich(g).catch((e) => console.warn('Could not prepare', g.name, e.message));
      await new Promise(setImmediate); // let clicks and other work through
    }
  };
  try { await Promise.all([work(), work(), work()]); } finally { enriching--; lastEnrich = Date.now(); }
}
const missingInfo = () => scanned.filter(needsFetch);

// The launchers' records and the ROM folders are read in a worker thread
const readPlatforms = () => new Promise((resolve, reject) => {
  const w = new Worker(path.join(__dirname, 'scan-worker.js'), { workerData: { emulators: config.emulators } });
  w.once('message', resolve);
  w.once('error', reject);
  w.once('exit', () => reject(new Error('The scan stopped unexpectedly'))); // no effect after a result
});

// If games were installed/removed or Steam playtimes changed, send the whole list to the UI.
let lastSig = '';
let scanning = null;
let leftovers = []; // shortcuts whose game was uninstalled
function scan() {
  scanning ||= (async () => {
    try {
      const { platform, roms } = await readPlatforms();
      const { games, left } = await scanner.combine(config, platform, (f) => shell.readShortcutLink(f));
      leftovers = left;
      const list = [...games, ...roms];
      const sig = JSON.stringify(list);
      if (sig !== lastSig) {
        lastSig = sig;
        scanned = list;
        disk.adopt(store.games, scanned.map((g) => g.key));
        pushAll();
        enrichAll(missingInfo());
        for (const k of [...exeCache.keys()]) if (!scanned.some((g) => g.key === k)) exeCache.delete(k);
      } else if (config.online && !enriching && Date.now() - lastEnrich > 5 * 60000) {
        // info that couldn't be fetched (connection error, or Steam's request limit in a big library)
        const missing = missingInfo();
        if (missing.length) enrichAll(missing);
      }
    } finally { scanning = null; }
    return scanned.map(view);
  })();
  return scanning;
}
const quietScan = () => scan().catch((e) => console.warn('Scan failed:', e.message));
// After a settings change: a scan that is already running still has the old settings
async function rescan() {
  if (scanning) await scanning.catch(() => {});
  lastSig = '';
  return scan();
}

// ---------- playtime tracking + "running now" ----------
let running = new Map(); // key -> process IDs
let lastTick = Date.now();
const activeRom = {}; // emulator id -> key of the last launched ROM (while the emulator runs, time goes to that ROM)
// Exe names in each game's folder (re-read when the scan changes); for emulators the emulator's exe
const exeCache = new Map(); // key -> Set(exe name)
async function refreshExeCache() {
  const inDir = new Map(); // several games added from one folder: each is only its own exe
  for (const g of scanned) if (g.source === 'shortcut' && g.installDir) inDir.set(g.installDir.toLowerCase(), (inDir.get(g.installDir.toLowerCase()) || 0) + 1);
  for (const g of scanned) {
    if (exeCache.has(g.key)) continue;
    if (g.source === 'emu') { exeCache.set(g.key, new Set([path.basename(g.launch).toLowerCase()])); continue; }
    const own = g.exe && /\.exe$/i.test(g.exe) ? new Set([path.basename(g.exe).toLowerCase()]) : null;
    const mixed = own && (inDir.get(g.installDir.toLowerCase()) > 1 || /[\\/](downloads|desktop|documents|games|indirilenler|masaüstü|belgeler|oyunlar)$/i.test(g.installDir));
    const list = mixed ? own : await tracker.listExes(g.installDir);
    exeCache.set(g.key, list.size || !own ? list : own);
  }
}
function gameExes(g) {
  const set = new Set(exeCache.get(g.key) || []);
  const cl = customLaunch(entry(g.key));
  if (cl && /\.exe$/i.test(cl)) set.add(path.basename(cl).toLowerCase()); // custom launch path such as a mod loader
  return set;
}

const KEEP_DAYS = 400; // daily playtime log: enough to look back over a year
function tick(names) {
  const now = Date.now();
  const dt = Math.min(now - lastTick, 60000); // don't inflate time after sleep/suspend
  lastTick = now;
  const games = scanned
    .filter((g) => g.source !== 'emu' || activeRom[g.emuId] === g.key) // while an emulator runs, time goes to the last launched ROM
    .map((g) => ({ key: g.key, exes: gameExes(g) }));
  const recency = (key) => Math.max(launching.get(key) || 0, entry(key).lastPlayed || 0);
  const nowRunning = new Map(tracker.matchRunning(names, games, recency)
    .map((key) => [key, [...games.find((g) => g.key === key).exes].flatMap((e) => names.get(e) || [])]));
  const day = tracker.dayOf(now);
  const oldest = tracker.dayOf(now - KEEP_DAYS * 864e5);
  for (const key of nowRunning.keys()) {
    const g = find(key);
    const s = entry(key);
    launching.delete(key); // seen running: "Starting" -> "Playing"
    // a daily log is kept for every game (stats chart); for Steam games Steam keeps the total itself
    s.days = Object.fromEntries(Object.entries({ ...s.days, [day]: (s.days?.[day] || 0) + dt }).filter(([d]) => d >= oldest));
    if (g.source === 'steam') continue;
    s.tracked = (s.tracked || 0) + dt;
    s.lastPlayed = now;
  }
  const expired = [...launching].filter(([, until]) => until < now).map(([k]) => k);
  expired.forEach((k) => launching.delete(k));
  const stopped = [...running.keys()].filter((k) => !nowRunning.has(k));
  const started = [...nowRunning.keys()].filter((k) => !running.has(k));
  // We hid the window for this game: bring it back once the game was seen running and has now closed.
  // If it was never detected, don't pop up over a game that may still be running; the tray icon still opens it.
  if (hiddenFor && stopped.includes(hiddenFor)) {
    if (win && !win.isDestroyed() && !win.isVisible()) showWindow();
    hiddenFor = null;
  } else if (hiddenFor && expired.includes(hiddenFor)) hiddenFor = null;
  // a Steam game just closed: Steam's servers have its new playtime a little later
  if (acc.steamKey && stopped.some((k) => k.startsWith('steam:'))) setTimeout(syncSteam, 90000);
  // the emulator was closed: opened again by hand, it may play something else
  for (const id of Object.keys(activeRom)) if (stopped.includes(activeRom[id])) delete activeRom[id];
  running = nowRunning;
  if (started.length || stopped.length || expired.length) save();
  else if (nowRunning.size) save(60000); // only the time went on: no need to write the file every few seconds
  for (const key of new Set([...nowRunning.keys(), ...stopped, ...expired])) { const g = scanned.find((x) => x.key === key); if (g) push(g, true); }
  updateTray();
}
// After pressing Play, blocks a second launch until the process shows up (at most 90 s)
const launching = new Map(); // key -> "starting" until this time
let hiddenFor = null; // game the window was hidden to the tray for

// Listing every program costs about 0.4 s of CPU, which a running game would feel. So while a game runs, only its own
// processes are looked up (free), and the full list is read once a minute to notice a second game.
let tickBusy = false;
let names = null; // last full list: Map(exe name -> process IDs)
let listedAt = 0;
async function pollRunning() {
  if (tickBusy || !scanned.length) return;
  tickBusy = true;
  try {
    await refreshExeCache();
    const pids = [...running.values()].flat();
    const playing = [...running.keys()].some((k) => !entry(k).hidden); // hidden: always-on tools, not a game being played
    if (launching.size || !pids.length || Date.now() - listedAt > (playing ? 60000 : 28000) || !pids.every(tracker.alive)) {
      names = await tracker.runningExes() || names;
      listedAt = Date.now();
    }
    if (names) tick(names);
  } catch (e) {
    console.warn('Tracking failed:', e.message);
  } finally { tickBusy = false; }
}
function startTracker() {
  pollRunning();
  let n = 0;
  // window hidden for a game: every 5 s, so it comes back quickly; while a game starts or runs: 10-15 s; otherwise 30 s
  setInterval(() => { if (++n % (launching.size ? 2 : hiddenFor ? 1 : running.size ? 3 : 6) === 0) pollRunning(); }, 5000);
}

// ---------- accounts (Steam, Xbox) ----------
let steamName = null; // no Steam sign-in needed: the account name comes from the local loginusers.vdf
let steamId = null; // SteamID64 of that account, for the optional Web API
const accountView = () => ({
  steam: { name: steamName, api: acc.steamKey ? { error: acc.steamApi?.error || null, synced: acc.steamApi?.synced || 0 } : null },
  xbox: acc.xbox ? { name: acc.xbox.gamertag, error: acc.xbox.error || null, synced: acc.xbox.synced || 0 } : null,
  xboxClientId: acc.xboxClientId || '',
  launchers: scanner.SOURCES.filter((p) => (p === 'ea' ? eaExe : launcherLink(p))), // platforms whose app is installed
});

// Links that open each platform's app; one is offered only if Windows has an app registered for it.
// EA's link only launches games (it shows an error without one), so the EA app is started by its exe.
const LAUNCHER_LINKS = {
  steam: 'steam://open/main', epic: 'com.epicgames.launcher://', xbox: 'msxbox://', ubisoft: 'uplay://', gog: 'goggalaxy://', riot: 'riotclient://', bnet: 'battlenet://', rockstar: 'rockstar://',
};
const launcherLink = (p) => (LAUNCHER_LINKS[p] && app.getApplicationNameForProtocol(LAUNCHER_LINKS[p]) ? LAUNCHER_LINKS[p] : null);
let eaExe = null; // read from the registry at startup
ipcMain.handle('platform:open', async (_e, p) => {
  if (p === 'ea' && eaExe) { const err = await shell.openPath(eaExe); if (err) throw new Error(err); return; }
  const u = launcherLink(p);
  if (!u) throw new Error('E_NOTFOUND');
  return shell.openExternal(u);
});

const dropStats = (id) => { for (const k of Object.keys(store.platformStats)) if (k.startsWith(`${id}:`)) delete store.platformStats[k]; };

async function syncXbox() {
  if (!acc.xbox) return;
  try {
    const t = await accounts.xboxRefresh(acc.xbox);
    const titles = await accounts.xboxStats(t);
    dropStats('xbox');
    for (const x of titles) store.platformStats[`xbox:${x.pfn}`] = { playtime: x.minutes, lastPlayed: x.lastPlayed };
    acc.xbox.gamertag = t.gamertag || acc.xbox.gamertag;
    acc.xbox.error = null;
    acc.xbox.synced = Date.now();
    save();
  } catch (e) {
    if (acc.xbox) acc.xbox.error = /^E_[A-Z_]+$/.test(e.message) ? e.message : 'E_XBOX_AUTH';
    console.warn('Xbox sync failed:', e.message, e.detail || '');
  }
  await saveAccounts();
  pushAll();
}

// Optional Steam Web API key: playtimes from Steam's servers (localconfig.vdf lags behind)
async function syncSteam() {
  if (!acc.steamKey || !steamId) return;
  acc.steamApi ||= {};
  try {
    const list = await md.fetchSteamPlaytimes(acc.steamKey, steamId);
    dropStats('steam');
    for (const x of list) store.platformStats[`steam:${x.appId}`] = { playtime: x.playtime, playtime2wks: x.playtime2wks, lastPlayed: x.lastPlayed };
    acc.steamApi = { error: null, synced: Date.now() };
    save();
  } catch (e) {
    acc.steamApi = { ...acc.steamApi, error: /^E_[A-Z_]+$/.test(e.message) ? e.message : 'E_STEAM_API' };
  }
  await saveAccounts();
  pushAll();
}

// ---------- Steam games that are not on this PC (their own tab, never part of the library) ----------
const APPS_FILE = path.join(DATA, 'steam-store.json'); // what Steam said about each game, so it is only asked once
let steamApps = null;
const steamCovers = new Map(); // id -> the cover Steam keeps on this PC, if any
let listing = null;
const otherSteamGames = () => (listing ||= (async () => {
  const dir = await steamPath;
  if (!dir) return { games: [], all: true };
  steamApps ||= disk.load(APPS_FILE, {}).data;
  // Steam's licence list has every game, also the family's. If it can't be read: the account through the Web API key, or what was ever played on this PC
  const licences = licensedApps(dir);
  const account = config.online && acc.steamKey && steamId ? await md.fetchSteamPlaytimes(acc.steamKey, steamId, true).catch(() => null) : null;
  const played = Object.entries(scanner.steamStats(dir)).map(([appId, s]) => ({ appId, ...s }));
  const times = new Map([...played, ...(account || [])].map((x) => [x.appId, x]));
  const owned = licences ? [...licences].map(([appId, own]) => ({ playtime: 0, lastPlayed: 0, ...times.get(appId), appId, family: !own })) : account || played;
  const ask = config.online ? owned.map((x) => x.appId).filter((id) => !steamApps[id]) : [];
  let failed = false;
  for (let i = 0; i < ask.length && !failed; i += 500) { // up to 5 requests at once
    const parts = [0, 100, 200, 300, 400].map((k) => ask.slice(i + k, i + k + 100)).filter((x) => x.length);
    try { Object.assign(steamApps, ...await Promise.all(parts.map(md.fetchSteamApps))); } catch (e) { failed = true; console.warn('Names of Steam games:', e.message); } // asked for again next time
  }
  if (ask.length) disk.write(APPS_FILE, Buffer.from(JSON.stringify(steamApps)));
  const games = scanner.notInstalled(owned, scanner.steamManifests(dir), steamApps);
  for (const g of games) {
    if (!steamCovers.has(g.id)) steamCovers.set(g.id, scanner.steamArt(dir, g.id).cover || null);
    const local = steamCovers.get(g.id);
    g.cover = local ? pathToFileURL(local).href : config.online ? g.cover : '';
  }
  return { games, all: !!(licences || account), key: !!acc.steamKey, failed };
})().finally(() => { listing = null; }));
ipcMain.handle('steam:others', async () => {
  const list = await otherSteamGames();
  const hidden = new Set(store.hiddenSteam);
  return { ...list, games: list.games.map((g) => ({ ...g, hidden: hidden.has(g.id) })) };
});
// Only hidden in that tab: once it is installed, the game is in the library like any other
ipcMain.handle('steam:hide', (_e, id, on) => {
  if (!isAppId(id)) throw new Error('E_NOTFOUND');
  store.hiddenSteam = [...store.hiddenSteam.filter((x) => x !== String(id)), ...(on ? [String(id)] : [])];
  library.soon();
});
// install: Steam's own window asks where to put the game; otherwise its page in the Steam library
ipcMain.handle('steam:go', (_e, id, install) => {
  if (!isAppId(id)) throw new Error('E_NOTFOUND');
  return shell.openExternal(install ? `steam://install/${id}` : `steam://nav/games/details/${id}`);
});

// ---------- statistics ----------
ipcMain.handle('stats:year', () => {
  const names = new Map(scanned.map((g) => [g.key, nameOf(g)]));
  return tracker.lastYear(Object.entries(store.games).filter(([, s]) => s.days && !s.hidden)
    .map(([key, s]) => ({ name: names.get(key) || s.custom?.name || s.meta?.title, days: s.days })));
});

// ---------- screenshots ----------
async function takeShot() {
  try {
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const size = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
    const src = sources.find((s) => s.display_id === String(d.id)) || sources[0];
    if (!src || src.thumbnail.isEmpty()) throw new Error('E_SHOT');
    // hidden programs (e.g. an always-on utility) don't count as games; if several are running, the latest launched one
    const game = scanned.filter((g) => running.has(g.key) && !entry(g.key).hidden)
      .sort((a, b) => (entry(b.key).lastPlayed || 0) - (entry(a.key).lastPlayed || 0))[0];
    const dir = path.join(shotRoot(), safeName(game ? nameOf(game) : 'Desktop'));
    await fs.promises.mkdir(dir, { recursive: true });
    const stamp = new Date().toLocaleString('sv').replace(/[: ]/g, (c) => (c === ' ' ? '_' : '-'));
    let file = path.join(dir, `${stamp}.png`);
    for (let i = 2; fs.existsSync(file); i++) file = path.join(dir, `${stamp}_${i}.png`); // two in the same second
    await fs.promises.writeFile(file, src.thumbnail.toPNG());
    notify(config.lang === 'en' ? 'Screenshot saved' : 'Ekran görüntüsü kaydedildi', path.relative(shotRoot(), file), () => shell.showItemInFolder(file));
    send('shots:new');
  } catch (e) {
    console.warn('Screenshot failed:', e.message);
  }
}

// Keys that work while another program is in front. Returns the ones that belong to another program already.
const HOTKEYS = { shotKey: takeShot, openKey: () => { showWindow(); send('search:open'); } };
function registerKeys(c) {
  globalShortcut.unregisterAll();
  return Object.keys(HOTKEYS).filter((k) => { try { return c[k] && !globalShortcut.register(c[k], HOTKEYS[k]); } catch { return true; } });
}

const isShot = (p) => /\.(png|jpe?g)$/i.test(p);
function listShots() {
  const root = shotRoot();
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()); } catch { return []; }
  return dirs.map((d) => {
    const dir = path.join(root, d.name);
    const files = fs.readdirSync(dir).filter(isShot).map((f) => {
      const p = path.join(dir, f);
      const t = fs.statSync(p).mtimeMs;
      return { path: p, url: pathToFileURL(p).href, thumb: `thumb://shot/?p=${encodeURIComponent(p)}&t=${Math.round(t)}`, t };
    }).sort((a, b) => b.t - a.t);
    return { folder: d.name, files };
  }).filter((x) => x.files.length).sort((a, b) => b.files[0].t - a.files[0].t);
}

const insideShots = (p) => { const r = path.relative(shotRoot(), p); return !!r && !r.startsWith('..') && !path.isAbsolute(r); };
const shotFile = (p) => { if (!p || !isShot(p) || !insideShots(p) || !fs.existsSync(p)) throw new Error('E_NOTFOUND'); return p; };

// Small previews: a gallery of full 4K pictures would need gigabytes of memory. Windows makes (and keeps) them itself.
async function shotThumb(p) {
  const im = await nativeImage.createThumbnailFromPath(shotFile(p), { width: 480, height: 270 });
  return im.toJPEG(82);
}
protocol.registerSchemesAsPrivileged([{ scheme: 'thumb', privileges: { standard: true, secure: true } }]);

// ---------- phone remote ----------
// The phone gets a slim library (no file paths) and images through the server, and can start games here.
let remoteServer = null;
let remotePort = null;
let remoteError = null;

const remoteApi = {
  token: () => config.remoteToken,
  rev: () => rev,
  library: () => ({
    pc: os.hostname(),
    lang: config.lang,
    accent: config.accent,
    version: app.getVersion(),
    games: scanned.map(phoneView),
    emulators: config.emulators.map((e) => ({ id: e.id, name: e.name, system: e.system || '' })),
    online: config.online,
  }),
  launch: async (key) => { await launchGame(key); const g = find(key); push(g); return phoneView(g); },
  // the phone may only change these; names, images and launch paths stay PC-only
  update: (key, p) => {
    const patch = {};
    for (const k of ['favorite', 'hidden', 'status']) if (k in p) patch[k] = p[k];
    updateGame(key, patch);
    const g = find(key);
    push(g);
    return phoneView(g);
  },
  news: (key) => steamNews(view(find(key)).steamAppId),
  achievements: (key) => achievements(key),
  imagePath: (key, kind) => (['hero', 'cover', 'logo', 'icon'].includes(kind) && Object.hasOwn(store.games, key || '') ? imgPath(store.games[key], kind) : null),
  shots: () => listShots().map((d) => ({ folder: d.folder, files: d.files.slice(0, 60).map((f) => ({ id: path.relative(shotRoot(), f.path), t: f.t })) })),
  shotPath: (id) => { try { return shotFile(path.join(shotRoot(), String(id || ''))); } catch { return null; } },
  shotThumb,
};

function phoneView(g) {
  const v = view(g);
  const r = entry(g.key).rev || 0;
  const images = Object.fromEntries(Object.entries(v.images).filter(([, u]) => u).map(([k]) => [k, `/api/img?key=${encodeURIComponent(g.key)}&kind=${k}&v=${r}`]));
  const pick = ['key', 'name', 'source', 'emuId', 'emuName', 'genres', 'developer', 'publisher', 'releaseDate', 'playtime', 'playtime2wks', 'lastPlayed', 'favorite', 'hidden', 'status', 'collections', 'running', 'launching', 'colors', 'days', 'timeSource', 'steamAppId'];
  return { ...Object.fromEntries(pick.map((k) => [k, v[k]])), description: v.description.slice(0, 700), images };
}

function remoteInfo() {
  const ips = remote.lanAddresses();
  const urls = remotePort ? ips.map((ip) => `http://${ip}:${remotePort}/#t=${config.remoteToken}`) : [];
  let qr = '';
  if (urls[0]) { const q = qrcode(0, 'M'); q.addData(urls[0]); q.make(); qr = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); }
  return { on: !!remoteServer, port: remotePort, urls, qr, error: remoteError || (remoteServer && !ips.length ? 'E_NONETWORK' : null) };
}

async function startRemote() {
  if (remoteServer) return;
  if (!config.remoteToken) { config.remoteToken = remote.newToken(); cfg.now(); }
  const server = remote.createServer(remoteApi);
  try {
    remotePort = await remote.listen(server);
    remoteServer = server;
    remoteError = null;
  } catch {
    remotePort = null;
    remoteError = 'E_PORT';
  }
}

function stopRemote() {
  remoteServer?.close();
  remoteServer?.closeAllConnections?.();
  remoteServer = null;
  remotePort = null;
}

ipcMain.handle('remote:get', () => remoteInfo());
ipcMain.handle('remote:set', async (_e, on) => {
  config.remote = !!on;
  cfg.now();
  if (config.remote) await startRemote(); else { stopRemote(); remoteError = null; }
  return remoteInfo();
});
// new pairing code: phones paired with the old QR code can't connect anymore
ipcMain.handle('remote:reset', () => {
  config.remoteToken = remote.newToken();
  cfg.now();
  return remoteInfo();
});

// ---------- updates (GitHub releases) ----------
// If GitHub has a newer release, the UI offers to download the installer and install it silently
// (the installer closes the old version and starts the new one).
let update = null; // { version, notes, url, size, sha256 }
let updating = false;

async function checkUpdate() {
  if (!config.checkUpdates) return;
  try {
    update = await updater.findUpdate(app.getVersion());
    if (update) send('update:available', update);
  } catch { /* offline or GitHub unreachable: try again later */ }
}

ipcMain.handle('update:get', () => update);
ipcMain.handle('update:install', async () => {
  if (!update) throw new Error('E_NOUPDATE');
  if (updating) return;
  updating = true;
  let sent = 0;
  try {
    const file = path.join(app.getPath('temp'), `Ludora-Setup-${update.version}.exe`);
    await updater.downloadUpdate(update, file, (p) => {
      if (p < 1 && Date.now() - sent < 200) return;
      sent = Date.now();
      send('update:progress', p);
      win?.setProgressBar(p < 1 ? p : -1);
    });
    // /S: silent, --updated: keep settings/shortcuts as an update, --force-run: start Ludora again when done
    await run(file, ['/S', '--updated', '--force-run']);
    setTimeout(quitApp, 500);
  } catch (e) {
    updating = false;
    win?.setProgressBar(-1);
    console.warn('Update failed:', e.message);
    throw new Error(e.message === 'E_DOWNLOAD' ? 'E_DOWNLOAD' : 'E_UPDATE');
  }
});

// ---------- IPC: library ----------
ipcMain.handle('library:scan', () => scan());
ipcMain.handle('library:get', () => (scanned.length ? scanned.map(view) : scan()));

ipcMain.handle('game:launch', (_e, key) => launchGame(key));

// Starts a program on its own; fails with an error if it can't be started (it used to fail silently).
// args: list, or a ready-made command line (GOG)
function run(exe, args = [], cwd) {
  const raw = typeof args === 'string';
  const opt = { cwd: cwd && fs.existsSync(cwd) ? cwd : path.dirname(exe), detached: true, stdio: 'ignore' };
  const start = (file, list, more) => new Promise((resolve, reject) => {
    const p = spawn(file, list, { ...opt, ...more });
    p.once('error', reject);
    p.once('spawn', () => { p.unref(); resolve(); });
  });
  return start(exe, raw ? [args] : args, { windowsVerbatimArguments: raw }).catch((e) => {
    if (e.code !== 'EACCES') throw e;
    // the program asks for admin rights: only Windows' own "start" can show that question
    const line = raw ? args : args.map((a) => `"${a}"`).join(' ');
    return start('cmd.exe', ['/d', '/s', '/c', `"start "" "${exe}" ${line}"`], { windowsVerbatimArguments: true, windowsHide: true });
  });
}

async function launchGame(key) {
  const g = find(key);
  const s = entry(key);
  if (running.has(key) || isLaunching(key)) throw new Error('E_RUNNING'); // don't open the same game twice
  launching.set(key, Date.now() + 90000);
  try {
    // Only paths found by the scanner or picked by the user in a file dialog are opened; the UI can't send arbitrary commands.
    const custom = customLaunch(s);
    const target = custom || g.launch;
    if (g.source === 'emu' && !custom) {
      if (!fs.existsSync(g.launch)) throw new Error('E_EMU_MISSING');
      const emu = config.emulators.find((x) => x.id === g.emuId);
      await run(g.launch, emus.romArgs(emu?.args, g.rom));
      activeRom[g.emuId] = key;
    } else if (g.args && !custom) {
      if (g.source === 'bnet' && !(await tracker.runningExes())?.has('battle.net.exe')) {
        // Battle.net ignores the launch command while it is still starting: open it, then ask for the game
        await run(g.launch);
        setTimeout(() => run(g.launch, g.args).catch((e) => console.warn('Battle.net:', e.message)), 15000);
      } else await run(g.launch, g.args, g.cwd);
    } else if (target.startsWith('shell:AppsFolder')) await run(path.join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe'), [target]); // Xbox / Microsoft Store game
    else if (/^[a-z][\w+.-]*:\/\//i.test(target)) await shell.openExternal(target);
    else { const err = await shell.openPath(target); if (err) throw new Error(err); }
  } catch (e) {
    launching.delete(key);
    console.warn('Could not start', g.name, e.message);
    throw new Error(/^E_[A-Z_]+$/.test(e.message) ? e.message : 'E_LAUNCH');
  }
  s.lastPlayed = Date.now();
  s.playCount = (s.playCount || 0) + 1;
  setTimeout(pollRunning, 3000);
  setTimeout(pollRunning, 8000);
  save();
  if (config.trayOnLaunch && win && !win.isDestroyed()) { win.hide(); hiddenFor = key; } // go to the tray when a game starts, leave the memory to the game
  updateTray();
  return view(g);
}

// Uninstall: opens the uninstall screen of the platform the game belongs to.
// The return value tells the UI what happened (to show Epic users where to uninstall).
ipcMain.handle('game:uninstall', async (_e, key) => {
  const g = find(key);
  if (g.source === 'emu') throw new Error('E_NOUNINSTALL');
  if (running.has(key)) throw new Error('E_RUNNING');
  if (g.source === 'steam' && g.steamAppId) { await shell.openExternal(`steam://uninstall/${g.steamAppId}`); return 'steam'; }
  if (g.source === 'epic') { await shell.openExternal('com.epicgames.launcher://'); return 'epic'; } // Epic has no uninstall link
  if (g.source === 'xbox') { await shell.openExternal(`ms-settings:appsfeatures-app?${g.key.slice(5)}`); return 'xbox'; }
  // EA, Ubisoft, GOG, Riot, Battle.net, Rockstar and shortcut games: the uninstall entry from Control Panel
  const hit = scanner.matchUninstall(await scanner.readUninstallEntries(), g, tracker.safeDir);
  if (hit) {
    // "start" uses Windows' own launch path: uninstallers that need admin rights get a UAC prompt
    spawn('cmd.exe', ['/d', '/s', '/c', `start "" ${hit.uninstall}`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
    return 'registry';
  }
  const exe = tracker.safeDir(g.installDir) ? scanner.findUninstallerExe(g.installDir) : null;
  if (exe) { const err = await shell.openPath(exe); if (err) throw new Error(err); return 'exe'; }
  throw new Error('E_NOUNINSTALL');
});

ipcMain.handle('game:update', (_e, key, patch) => updateGame(key, patch));
function updateGame(key, patch) {
  const g = find(key);
  const s = entry(key);
  if ('favorite' in patch) s.favorite = !!patch.favorite;
  if ('hidden' in patch) s.hidden = !!patch.hidden;
  if ('name' in patch) {
    const n = String(patch.name || '').trim().slice(0, 120);
    if (n) s.custom.name = n; else delete s.custom.name;
  }
  if ('status' in patch) {
    if (['playing', 'completed', 'backlog', 'dropped'].includes(patch.status)) s.status = patch.status; else delete s.status;
  }
  if ('collections' in patch) {
    const cols = [...new Set([].concat(patch.collections || []).map((x) => String(x).trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
    if (cols.length) s.collections = cols; else delete s.collections;
  }
  save();
  return view(g);
}

// ---------- games added by hand ----------
// paths: files dropped on the window (their real paths come from the preload script); without paths a file dialog opens
ipcMain.handle('game:add', async (_e, paths) => {
  let files = [].concat(paths || []).map(String).filter((f) => scanner.ADDABLE.includes(path.extname(f).toLowerCase()) && fs.existsSync(f));
  if (!paths) {
    const r = await pickFile({ filters: [{ name: 'Program', extensions: scanner.ADDABLE.map((x) => x.slice(1)) }], properties: ['openFile', 'multiSelections', 'dontAddToRecent'] });
    files = r || [];
  }
  if (!files.length) return { added: [], already: 0, games: scanned.map(view) };
  const before = new Set(config.files);
  config.files = [...new Set([...config.files, ...files])];
  await rescan();
  const mine = scanned.filter((g) => files.includes(g.added));
  const elsewhere = files.filter((f) => !mine.some((g) => g.added === f)); // the game is already there through a platform (e.g. Steam), or it isn't installed
  config.files = config.files.filter((f) => !elsewhere.includes(f));
  cfg.now();
  const added = mine.filter((g) => !before.has(g.added)).map((g) => g.key);
  const gone = files.filter((f) => leftovers.includes(f)).length;
  return { added, gone, already: files.length - added.length - gone, games: scanned.map(view) };
});
ipcMain.handle('game:removeAdded', (_e, key) => {
  const g = find(key);
  config.files = config.files.filter((f) => f !== g.added);
  cfg.now();
  return rescan(); // playtime and pictures stay: they are back if the game is added again
});

// Windows forgets the last folder between dialogs, so it is remembered per app run
let lastDir;
async function pickFile(opt) {
  const r = await dialog.showOpenDialog(win, { defaultPath: lastDir, properties: ['openFile', 'dontAddToRecent'], ...opt });
  if (r.canceled) return null;
  lastDir = path.dirname(r.filePaths[0]);
  return r.filePaths;
}

// reset=true: back to the default (the platform's own) launch path
ipcMain.handle('game:setLaunch', async (_e, key, reset) => {
  const g = find(key);
  const s = entry(key);
  if (reset) delete s.custom.launch;
  else {
    const f = await pickFile({ defaultPath: g.installDir || lastDir, filters: [{ name: 'Program', extensions: ['exe', 'lnk', 'bat', 'cmd', 'url'] }] });
    if (!f) return view(g);
    s.custom.launch = wrote(f[0]);
  }
  save();
  return view(g);
});

// Steam's own local record: how many achievements are unlocked, the latest ones and the ones most players have
async function achievements(key) {
  const g = find(key);
  if (g.source !== 'steam') return null;
  const a = scanner.steamAchievements(await steamPath, g.steamAppId);
  if (!a) return null;
  const icon = (x) => ({ ...x, icon: x.icon && config.online ? `https://shared.fastly.steamstatic.com/community_assets/images/apps/${g.steamAppId}/${x.icon}.jpg` : '' });
  return { ...a, unlocked: a.unlocked.map(icon), locked: a.locked.map(icon) };
}
ipcMain.handle('game:achievements', (_e, key) => achievements(key));

const newsCache = new Map(); // appId -> { at, items } (30 min)
ipcMain.handle('steam:news', (_e, appId) => steamNews(appId));
async function steamNews(appId) {
  if (!config.online) return [];
  if (!isAppId(appId)) return [];
  const c = newsCache.get(appId);
  if (c && Date.now() - c.at < 30 * 60000) return c.items;
  try {
    const items = await md.fetchSteamNews(appId);
    newsCache.set(appId, { at: Date.now(), items });
    return items;
  } catch { return c?.items || []; } // not remembered: asked again next time
}

ipcMain.handle('steam:search', (_e, term) => {
  const q = String(term || '').trim().slice(0, 100);
  return q ? md.searchSteam(q) : [];
});

// Drops what was downloaded for the old Steam match; pictures the user chose stay
function forgetInfo(s) {
  s.meta = undefined;
  delete s.smallCover;
  s.images = s.images?.icon ? { icon: s.images.icon } : {};
}
// Manually match the game to a Steam page (id=null: back to automatic). Info and images are downloaded again.
ipcMain.handle('game:setSteamId', async (_e, key, id) => {
  const g = find(key);
  const s = entry(key);
  if (id === null) delete s.custom.steamAppId;
  else if (isAppId(id)) s.custom.steamAppId = String(id);
  else throw new Error('E_NOTFOUND');
  forgetInfo(s);
  await enrich(g, true);
  return view(g);
});

ipcMain.handle('game:refetch', async (_e, key) => {
  const g = find(key);
  const s = entry(key);
  s.meta = undefined;
  delete s.smallCover;
  s.images = {};
  await enrich(g, true);
  return view(g);
});

async function setImage(key, kind, { url, file }) {
  if (!['hero', 'cover', 'logo'].includes(kind)) throw new Error('E_IMGTYPE');
  const g = find(key);
  const s = entry(key);
  s.custom.images ||= {};
  if (!url && !file) delete s.custom.images[kind]; // back to default
  else {
    if (url && !/^https?:\/\//i.test(url)) throw new Error('E_URL');
    const ext = (path.extname(file || new URL(url).pathname) || '.jpg').toLowerCase().replace(/[^.a-z0-9]/g, '');
    const to = path.join(dirOf(key), `custom_${kind}${ext}`);
    if (file) {
      const data = await fs.promises.readFile(file);
      if (!md.isImage(data)) throw new Error('E_IMGTYPE');
      await fs.promises.mkdir(path.dirname(to), { recursive: true });
      await fs.promises.writeFile(to, data);
    } else if (!await md.download(url, to).catch(() => false)) throw new Error('E_DOWNLOAD');
    s.custom.images[kind] = wrote(to);
  }
  recolor(s);
  s.rev = Date.now();
  save();
  return view(g);
}
// url: link, null = back to default, undefined = pick a file
ipcMain.handle('game:setImage', async (_e, key, kind, url) => {
  if (url !== undefined) return setImage(key, kind, { url });
  const f = await pickFile({ filters: [{ name: 'Image', extensions: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'] }] });
  return f ? setImage(key, kind, { file: f[0] }) : view(find(key));
});
ipcMain.handle('game:dropImage', (_e, key, kind, file) => setImage(key, kind, { file: String(file) }));

// Pictures made by players, from SteamGridDB (needs the user's own free key, kept encrypted like the Steam key)
ipcMain.handle('grid:key', async (_e, key) => {
  const k = String(key || '').trim();
  if (k && !/^[\w-]{16,80}$/.test(k)) throw new Error('E_GRID_KEY');
  if (k) { await md.fetchGridImages(k, 'cover', 'Portal 2', '620'); acc.gridKey = k; } else delete acc.gridKey; // tried out before it is saved
  await saveAccounts();
});
ipcMain.handle('grid:images', (_e, key, kind) => {
  if (!['hero', 'cover', 'logo'].includes(kind)) throw new Error('E_IMGTYPE');
  if (!acc.gridKey) return null;
  const g = find(key);
  const s = entry(key);
  return md.fetchGridImages(acc.gridKey, kind, nameOf(g), s.custom.steamAppId || g.steamAppId || s.meta?.steamAppId);
});

// Opens the game's page in the Steam library
ipcMain.handle('game:showInSteam', (_e, key) => {
  const g = find(key);
  if (g.source !== 'steam' || !isAppId(g.steamAppId)) throw new Error('E_NOTFOUND');
  return shell.openExternal(`steam://nav/games/details/${g.steamAppId}`);
});

ipcMain.handle('game:openFolder', (_e, key) => {
  const g = find(key);
  if (g.rom) return shell.showItemInFolder(g.rom);
  if (g.installDir && fs.existsSync(g.installDir)) return shell.openPath(g.installDir);
  if (g.shortcut) return shell.showItemInFolder(g.shortcut);
  throw new Error('E_NOFOLDER');
});

// ---------- IPC: settings ----------
const configView = () => ({ ...config, shotRoot: shotRoot(), systems: emus.SYSTEMS, appVersion: app.getVersion(), restored: loadedLibrary.restored });
ipcMain.handle('config:get', () => configView());
ipcMain.handle('config:set', (_e, c) => applySettings(c));
async function applySettings(c, more = {}) {
  const next = {
    ...config, // files, emulators, shotDir, remote and the window position are changed through their own calls
    folders: [].concat(c.folders || []).map(String),
    off: [].concat(c.off || []).filter((x) => scanner.SOURCES.includes(x)),
    lang: c.lang === 'en' ? 'en' : 'tr',
    accent: /^#[0-9a-f]{6}$/i.test(c.accent) ? c.accent : DEFAULTS.accent,
    shotKey: typeof c.shotKey === 'string' && c.shotKey ? c.shotKey : DEFAULTS.shotKey,
    openKey: typeof c.openKey === 'string' ? c.openKey : '',
    closeToTray: c.closeToTray !== false,
    trayOnLaunch: c.trayOnLaunch !== false,
    autostart: !!c.autostart,
    online: c.online !== false,
    checkUpdates: c.checkUpdates !== false,
    ...more,
  };
  const changed = (...keys) => JSON.stringify(keys.map((k) => next[k])) !== JSON.stringify(keys.map((k) => config[k]));
  if (changed('shotKey', 'openKey') && registerKeys(next).some((k) => changed(k))) {
    registerKeys(config);
    throw new Error('E_HOTKEY');
  }
  const places = changed('folders', 'files', 'emulators', 'off');
  const info = changed('lang') || (next.online && !config.online); // new language, or fetch what was skipped while offline
  const autostart = changed('autostart');
  config = next;
  cfg.now();
  rev++;
  if (autostart) applyAutostart(); // the startup entry is touched only when the user changes the setting
  lastTraySig = ''; // the menu language may have changed
  updateTray();
  if (info) enrichAll(missingInfo());
  return places ? rescan() : scanned.map(view);
}
ipcMain.handle('dialog:folder', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'dontAddToRecent'], defaultPath: lastDir });
  if (r.canceled) return null;
  lastDir = path.dirname(r.filePaths[0]);
  return r.filePaths[0];
});
ipcMain.handle('app:openData', () => shell.openPath(DATA)); // backups and ludora.log

// ---------- backup file (another PC, or before Windows is installed again) ----------
// Accounts and keys are never part of it. The user's own pictures travel inside the file.
ipcMain.handle('data:export', async () => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), `Ludora ${tracker.dayOf(Date.now())}.json`), filters: [{ name: 'Ludora', extensions: ['json'] }] });
  if (r.canceled) return false;
  const pictures = [];
  for (const [key, s] of Object.entries(store.games)) for (const [kind, p] of Object.entries(s.custom?.images || {})) if (has(p)) pictures.push({ key, kind, ext: path.extname(p), data: fs.readFileSync(p, 'base64') });
  const { folders, files, off, lang, accent, closeToTray, trayOnLaunch, online, checkUpdates, emulators } = config;
  await fs.promises.writeFile(r.filePath, JSON.stringify({ ludora: app.getVersion(), games: disk.ownData(store.games), hiddenSteam: store.hiddenSteam, settings: { folders, files, off, lang, accent, closeToTray, trayOnLaunch, online, checkUpdates, emulators }, pictures }));
  return true;
});

// Also reads the daily copies in the "backups" folder. The file may come from somewhere else, so it must not be able to run
// commands or reach other computers: only programs on this PC's drives, none of Windows itself, and start arguments
// only for emulators Ludora knows.
const onThisPc = (p) => typeof p === 'string' && /^[a-z]:\\/i.test(p);
const ownProgram = (p) => onThisPc(p) && !/^[a-z]:\\windows\\/i.test(path.resolve(p)) && scanner.ADDABLE.includes(path.extname(p).toLowerCase());
ipcMain.handle('data:import', async () => {
  const f = await pickFile({ filters: [{ name: 'Ludora', extensions: ['json'] }] });
  if (!f) return null;
  const b = disk.parse(f[0]);
  const games = b?.games && typeof b.games === 'object' ? disk.ownData(b.games) : {};
  if (!Object.keys(games).length) throw new Error('E_BACKUP');
  fs.mkdirSync(path.join(DATA, 'backups'), { recursive: true });
  fs.writeFileSync(path.join(DATA, 'backups', 'before-restore.json'), JSON.stringify(store)); // so even this can be undone
  const inCache = (p) => typeof p === 'string' && path.resolve(p).toLowerCase().startsWith(CACHE.toLowerCase() + path.sep) && fs.existsSync(p);
  for (const [key, { custom }] of Object.entries(games)) {
    if (!custom) continue;
    if (custom.images) custom.images = Object.fromEntries(Object.entries(custom.images).filter(([, p]) => inCache(p))); // paths of another PC mean nothing here
    if (!ownProgram(custom.launch)) delete custom.launch;
    const s = store.games[key];
    if (s?.meta && custom.steamAppId && custom.steamAppId !== s.custom?.steamAppId) forgetInfo(s);
  }
  disk.restore(store.games, games);
  for (const x of Array.isArray(b.pictures) ? b.pictures : []) {
    const data = Buffer.from(String(x?.data || ''), 'base64');
    if (!Object.hasOwn(store.games, x?.key) || !['hero', 'cover', 'logo'].includes(x.kind) || !/^\.(jpe?g|png|webp|gif|avif)$/i.test(x.ext) || !md.isImage(data)) continue;
    const to = path.join(dirOf(x.key), `custom_${x.kind}${x.ext.toLowerCase()}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(wrote(to), data);
    const s = store.games[x.key];
    ((s.custom ||= {}).images ||= {})[x.kind] = to;
    s.rev = Date.now();
    recolor(s);
  }
  const list = (x) => (Array.isArray(x) ? x : []);
  store.hiddenSteam = [...new Set([...store.hiddenSteam, ...list(b.hiddenSteam).filter(isAppId).map(String)])];
  save(0);
  // Folders, single games and emulators are added to the ones here. Keys and the start with Windows stay as they are on this PC.
  const s = b.settings || {};
  const emulators = list(s.emulators).filter((e) => /^[\w-]{1,20}$/.test(e?.id) && !config.emulators.some((x) => x.id === e.id) && ownProgram(e.exe) && /\.exe$/i.test(e.exe));
  const sameArgs = (e) => !e.args || e.args === '"{rom}"' || (emus.presetFor(e.exe).exts.length > 0 && !/[\\/]{2}/.test(e.args));
  await applySettings({ ...config, ...s, folders: [...new Set([...config.folders, ...list(s.folders).filter(onThisPc)])], shotKey: config.shotKey, openKey: config.openKey, autostart: config.autostart }, {
    files: [...new Set([...config.files, ...list(s.files).filter(ownProgram)])],
    emulators: [...config.emulators, ...emulators.map((e) => emulator({ ...e, romDir: onThisPc(e.romDir) ? e.romDir : '', args: sameArgs(e) ? e.args : '' }))],
  });
  await rescan();
  return { count: Object.keys(games).length, check: emulators.filter((e) => !sameArgs(e)).map((e) => String(e.name)), config: configView(), games: scanned.map(view) };
});

// ---------- IPC: screenshots ----------
ipcMain.handle('shots:list', () => listShots());
ipcMain.handle('shots:reveal', (_e, p) => {
  if (!p) { fs.mkdirSync(shotRoot(), { recursive: true }); return shell.openPath(shotRoot()); }
  return shell.showItemInFolder(shotFile(p));
});
// Deleting moves to the Recycle Bin (so a mistake can be undone)
ipcMain.handle('shots:delete', async (_e, p) => {
  await shell.trashItem(shotFile(p));
  const dir = path.dirname(p);
  if (dir !== shotRoot() && !fs.readdirSync(dir).length) fs.rmdirSync(dir); // remove the game's folder if it's now empty
});
ipcMain.handle('shots:copy', async (_e, p) => {
  const im = nativeImage.createFromPath(shotFile(p));
  if (im.isEmpty()) throw new Error('E_NOTFOUND');
  await clipboard.write([new ClipboardItem({ 'image/png': new Blob([im.toPNG()], { type: 'image/png' }) })]);
});
ipcMain.handle('clipboard:text', (_e, s) => clipboard.writeText(String(s).slice(0, 500)));
ipcMain.handle('shots:pickDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory', 'dontAddToRecent'], defaultPath: shotRoot() });
  if (!r.canceled) { config.shotDir = r.filePaths[0]; cfg.now(); }
  return configView();
});

// ---------- IPC: platform accounts ----------
ipcMain.handle('accounts:get', () => accountView());
ipcMain.handle('accounts:connect', async (_e, id, opts = {}) => {
  if (id === 'steam') {
    const key = String(opts.key || '').trim();
    if (!/^[0-9A-F]{32}$/i.test(key)) throw new Error('E_STEAM_KEY');
    if (!steamId) throw new Error('E_STEAM_NOUSER');
    await md.fetchSteamPlaytimes(key, steamId); // check the key and the profile before saving it
    acc.steamKey = key;
    await syncSteam();
    return accountView();
  }
  if (id !== 'xbox') throw new Error('E_NOTFOUND');
  const clientId = String(opts.clientId || acc.xboxClientId || '').trim();
  acc.xbox = await accounts.xboxLogin(win, clientId);
  acc.xboxClientId = clientId;
  await saveAccounts();
  await syncXbox();
  return accountView();
});
ipcMain.handle('accounts:disconnect', async (_e, id) => {
  if (id !== 'xbox' && id !== 'steam') throw new Error('E_NOTFOUND');
  if (id === 'xbox') delete acc.xbox; else { delete acc.steamKey; delete acc.steamApi; }
  dropStats(id);
  await saveAccounts();
  save();
  pushAll();
  return accountView();
});
ipcMain.handle('accounts:sync', async () => { await Promise.all([syncXbox(), syncSteam()]); return accountView(); });

// ---------- IPC: emulators ----------
const pickedExes = new Set(); // the UI can only save exes picked in a file dialog
ipcMain.handle('emu:pickExe', async () => {
  const f = await pickFile({ filters: [{ name: 'Program', extensions: ['exe'] }] });
  if (!f) return null;
  pickedExes.add(f[0]);
  return { exe: f[0], ...emus.presetFor(f[0]) };
});
const emulator = (e) => ({
  id: e.id,
  name: String(e.name || 'Emulator').slice(0, 60),
  exe: e.exe,
  args: String(e.args || '"{rom}"'),
  romDir: String(e.romDir || ''),
  exts: [].concat(e.exts || []).map((x) => String(x).trim().replace(/^\./, '').toLowerCase()).filter(Boolean),
  system: emus.SYSTEMS.includes(e.system) ? e.system : '',
});
ipcMain.handle('emu:save', (_e, e) => {
  const old = config.emulators.find((x) => x.id === e.id);
  const exe = String(e.exe || '');
  if (!(old?.exe === exe || pickedExes.has(exe))) throw new Error('E_EMU_MISSING');
  const emu = emulator({ ...e, id: old?.id || `e${Date.now().toString(36)}`, exe });
  config.emulators = old ? config.emulators.map((x) => (x.id === emu.id ? emu : x)) : [...config.emulators, emu];
  cfg.now();
  return rescan();
});
ipcMain.handle('emu:remove', (_e, id) => {
  config.emulators = config.emulators.filter((x) => x.id !== id);
  cfg.now();
  return rescan();
});
ipcMain.handle('emu:open', (_e, id) => {
  const emu = config.emulators.find((x) => x.id === id);
  if (!emu || !fs.existsSync(emu.exe)) throw new Error('E_EMU_MISSING');
  return run(emu.exe);
});

// ---------- window and system tray ----------
let tray = null;
let quitting = false;
let lastTraySig = '';

function showWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function quitApp() {
  quitting = true;
  app.quit();
}

// Right-click menu: open, playing now, last 5 played games (click to launch), screenshots, quit
function updateTray() {
  if (!tray) return;
  const en = config.lang === 'en';
  const games = scanned.filter((g) => g.source !== 'emu' && !entry(g.key).hidden);
  const playing = games.filter((g) => running.has(g.key)).map(nameOf);
  const recent = games.map((g) => ({ key: g.key, name: nameOf(g), at: lastPlayedOf(g), running: running.has(g.key), launching: isLaunching(g.key) }))
    .filter((v) => v.at).sort((a, b) => b.at - a.at).slice(0, 5);
  const sig = JSON.stringify([config.lang, playing, recent.map((v) => [v.key, v.name, v.running, v.launching])]);
  if (sig === lastTraySig) return;
  lastTraySig = sig;
  tray.setToolTip((playing.length ? `Ludora — ${playing.join(', ')}` : 'Ludora').slice(0, 120));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: en ? 'Open Ludora' : "Ludora'yı aç", click: showWindow },
    ...(playing.length ? [{ type: 'separator' }, { label: `${en ? 'Playing' : 'Oynuyor'}: ${playing.join(', ')}`, enabled: false }] : []),
    ...(recent.length ? [
      { type: 'separator' },
      { label: en ? 'Recently played' : 'Son oynananlar', enabled: false },
      ...recent.map((v) => ({
        label: v.running ? `● ${v.name}` : v.name,
        enabled: !v.running && !v.launching,
        click: () => launchGame(v.key).then(() => push(find(v.key))).catch(() => {}), // the reason is in the log
      })),
    ] : []),
    { type: 'separator' },
    { label: en ? 'Screenshots folder' : 'Ekran görüntüleri klasörü', click: () => { fs.mkdirSync(shotRoot(), { recursive: true }); shell.openPath(shotRoot()); } },
    { label: en ? 'Quit' : 'Çıkış', click: quitApp },
  ]));
}

function createTray() {
  tray = new Tray(ICON || nativeImage.createEmpty()); // .ico path: Windows picks the right size for the display scale
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  tray.on('balloon-click', () => noteClicked());
  updateTray();
}

// Windows notification. Not Electron's Notification class: that one writes a Start menu shortcut called "Electron" with our
// app ID, and Windows then shows its icon for Ludora on the taskbar (Ludora.exe is Electron's own file, see the README)
let noteClicked = showWindow;
function notify(title, content, onClick = showWindow) {
  noteClicked = onClick;
  tray?.displayBalloon({ title, content, iconType: 'none', noSound: true }); // a screenshot already has its own short shutter sound
}
// The test version 1.6.0 did leave such a shortcut
function removeStrayShortcut() {
  const file = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  try { if (shell.readShortcutLink(file).appUserModelId === APP_ID) fs.rmSync(file); } catch { /* there is none */ }
}

// Start with Windows: only in the installed build (in dev mode don't register electron.exe at startup)
function applyAutostart() {
  if (!app.isPackaged) return;
  app.setLoginItemSettings({ openAtLogin: !!config.autostart, args: ['--hidden'] });
}

// The last window position; ignored if that screen is no longer connected
function lastBounds() {
  const b = config.win;
  const visible = b && screen.getAllDisplays().some(({ workArea: w }) => b.x + b.width > w.x + 100 && b.x < w.x + w.width - 100 && b.y > w.y - 20 && b.y < w.y + w.height - 100);
  return visible ? { x: b.x, y: b.y, width: b.width, height: b.height } : { width: 1440, height: 900 }; // larger than the screen: Windows shrinks it
}
function rememberBounds() {
  if (win.isMinimized() || win.isFullScreen()) return;
  config.win = { ...win.getNormalBounds(), max: win.isMaximized() };
  cfg.soon(2000);
}

const saveAll = () => { library.flush(); cfg.flush(); };

function createWindow() {
  const hidden = process.argv.includes('--hidden'); // at Windows startup: start in the tray, otherwise show right away
  win = new BrowserWindow({
    ...lastBounds(),
    minWidth: 900,
    minHeight: 560,
    show: !hidden,
    backgroundColor: '#0c0d12',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#e8e8ef', height: 40 },
    icon: ICON, // build/icon.ico (or icon.png): window and taskbar icon
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, autoplayPolicy: 'no-user-gesture-required' }, // so the shutter sound plays even when the window is in the background
  });
  if (config.win?.max && !hidden) win.maximize();
  win.removeMenu();
  const page = path.join(__dirname, '..', 'renderer', 'index.html');
  win.loadFile(page);
  // open external links in the browser, not inside the app; the window itself never leaves its page
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (url !== pathToFileURL(page).href) e.preventDefault(); });
  // right-click in a text field (Electron has no such menu of its own)
  win.webContents.on('context-menu', (_e, p) => {
    if (!p.isEditable) return;
    const en = config.lang === 'en';
    Menu.buildFromTemplate([
      { role: 'cut', label: en ? 'Cut' : 'Kes', enabled: p.editFlags.canCut },
      { role: 'copy', label: en ? 'Copy' : 'Kopyala', enabled: p.editFlags.canCopy },
      { role: 'paste', label: en ? 'Paste' : 'Yapıştır', enabled: p.editFlags.canPaste },
    ]).popup({ window: win });
  });
  // Ludora stays open for days: if the page crashes (graphics driver, memory), load it again instead of staying blank
  let crashes = 0;
  win.webContents.on('render-process-gone', (_e, d) => {
    console.warn('The window crashed:', d.reason, d.exitCode);
    if (d.reason === 'clean-exit' || ++crashes > 3) return;
    setTimeout(() => { if (!win.isDestroyed()) win.webContents.reload(); }, 500);
    setTimeout(() => { crashes--; }, 60000);
  });

  // Close (X): if enabled, keep running in the tray; tell the user once the first time
  win.on('close', (e) => {
    if (quitting || !config.closeToTray) return;
    e.preventDefault();
    win.hide();
    if (!config.trayHintShown) {
      config.trayHintShown = true;
      cfg.soon();
      const en = config.lang === 'en';
      notify(en ? 'Ludora is still running' : 'Ludora arka planda çalışıyor',
        en ? 'Playtime tracking and the screenshot key keep working. Right-click the tray icon to quit.' : 'Süre ölçümü ve ekran görüntüsü tuşu çalışmaya devam ediyor. Kapatmak için tepsideki simgeye sağ tıkla.');
    }
  });
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) win.on(ev, rememberBounds);
  win.on('session-end', saveAll); // Windows is shutting down
  for (const ev of ['enter-full-screen', 'leave-full-screen']) win.on(ev, () => send('window:fullscreen', win.isFullScreen()));

  // If a game is installed/removed while the app is open: rescan quietly when the window gets focus and periodically
  let lastFocusScan = 0;
  win.on('focus', () => { if (Date.now() - lastFocusScan > 15000) { lastFocusScan = Date.now(); quietScan(); } });
}
ipcMain.handle('window:fullscreen', (_e, on) => win.setFullScreen(on ?? !win.isFullScreen()));

app.on('second-instance', showWindow); // opening it again (desktop shortcut etc.) shows the existing window
const APP_ID = 'com.gamecenter.app';
app.setAppUserModelId(APP_ID); // kept from the GameCenter days: notifications, taskbar grouping and the autostart entry stay the same
app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => { globalShortcut.unregisterAll(); saveAll(); });
// don't quit when the window is hidden to the tray; only quit for real
app.on('window-all-closed', () => { if (quitting || !config.closeToTray) app.quit(); });

app.whenReady().then(async () => {
  if (!config.lang) config.lang = app.getLocale().toLowerCase().startsWith('tr') ? 'tr' : 'en'; // start in English on non-Turkish Windows
  nativeTheme.themeSource = 'dark'; // menus and file dialogs match the app
  acc = await accounts.loadAccounts(ACC_FILE);
  if (!acc.steamKey) dropStats('steam');
  if (!acc.xbox) dropStats('xbox');
  protocol.handle('thumb', async (req) => {
    try { return new Response(await shotThumb(new URL(req.url).searchParams.get('p')), { headers: { 'content-type': 'image/jpeg', 'cache-control': 'max-age=31536000' } }); } catch { return new Response(null, { status: 404 }); }
  });
  if (fromGameCenter && config.autostart) applyAutostart(); // the exe is now Ludora.exe: point the Windows startup entry at it
  removeStrayShortcut();
  createWindow();
  createTray();
  setInterval(quietScan, 180000); // also scanned on focus; rarely in the background
  startTracker();
  for (const k of registerKeys(config)) console.warn('This key belongs to another program:', k, config[k]);
  scanner.eaAppPath().then((p) => { eaExe = p; });
  const sa = scanner.steamAccount(await steamPath);
  steamName = sa?.name || null;
  steamId = sa?.id || null;
  syncSteam();
  setInterval(syncSteam, 10 * 60000);
  syncXbox();
  setInterval(syncXbox, 15 * 60000);
  setTimeout(checkUpdate, 8000);
  setInterval(checkUpdate, 6 * 3600000);
  if (config.remote) startRemote();
}).catch((e) => {
  console.warn('Could not start:', e.stack);
  dialog.showErrorBox('Ludora', `${e.message}\n\n${LOG_FILE}`);
  app.exit(1);
});
