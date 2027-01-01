// Game finder: Steam, Epic, Xbox (Game Pass / Microsoft Store), EA, Ubisoft, GOG, Riot, Battle.net, Rockstar
// + games the user added. Independent of Electron (readLink is passed in so this can be tested).
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const SOURCES = ['steam', 'epic', 'xbox', 'ea', 'ubisoft', 'gog', 'riot', 'bnet', 'rockstar'];

// Things in Steam's library files that are not games
const NOT_A_GAME = /redistributable|steamworks|\bproton\b|steamvr|runtime|dedicated server|soundtrack|wallpaper engine/i;

function parseVdf(text) {
  const tokens = text.match(/"(?:[^"\\]|\\.)*"|[{}]/g) || [];
  const unq = (t) => t.slice(1, -1).replace(/\\(.)/g, '$1');
  let i = 0;
  const obj = () => {
    const o = {};
    while (i < tokens.length) {
      const t = tokens[i++];
      if (t === '}') return o;
      const next = tokens[i++];
      o[unq(t)] = next === '{' ? obj() : unq(next ?? '""');
    }
    return o;
  };
  return obj();
}

// For comparing names. Latin names keep a-z and 0-9; names in other scripts (原神, Ведьмак) keep their own letters,
// otherwise they would all become "" and count as the same game.
const norm = (s) => {
  const t = String(s).toLowerCase().replace(/[™®©]/g, '').normalize('NFKD');
  return t.replace(/(?=\p{L})\P{Script=Latin}/u.test(t) ? /[^\p{L}\p{N}]/gu : /[^a-z0-9]/g, '');
};
// VDF key casing differs between installs ("Valve" / "valve")
const pick = (o, ...keys) => keys.reduce((a, k) => a && a[Object.keys(a).find((x) => x.toLowerCase() === k.toLowerCase())], o);

function readSafe(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch { return null; }
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 32 << 20, timeout: 60000 }, (err, out) => resolve(err ? '' : out));
  });
}

// EA app: its link (link2ea://) only launches games and shows an error without one, so the app is opened by its exe
async function eaAppPath() {
  const key = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Electronic Arts\\EA Desktop';
  const v = (await regExport(key))[key] || {};
  return [v.LauncherAppPath, v.ClientPath].find((p) => p && /\.exe$/i.test(p) && fs.existsSync(p)) || null;
}

// ---------- Steam ----------
// Steam install folder (from the registry, Unicode: paths with non-ASCII characters are read correctly)
async function findSteamPath() {
  const key = 'HKEY_CURRENT_USER\\Software\\Valve\\Steam';
  const p = (await regExport(key))[key]?.SteamPath;
  return p ? path.normalize(p) : 'C:\\Program Files (x86)\\Steam';
}

// userdata/<account>/config of the account used most recently on this PC
function steamUserDir(steamPath) {
  const ud = path.join(steamPath, 'userdata');
  let best = null;
  try {
    for (const d of fs.readdirSync(ud)) {
      const dir = path.join(ud, d, 'config');
      try { const t = fs.statSync(path.join(dir, 'localconfig.vdf')).mtimeMs; if (!best || t > best.t) best = { dir, t }; } catch { /* not an account */ }
    }
  } catch { /* no Steam */ }
  return best?.dir || null;
}

// Playtime lives in Steam's local file localconfig.vdf
function steamStats(steamPath) {
  const dir = steamUserDir(steamPath);
  if (!dir) return {};
  const apps = pick(parseVdf(readSafe(path.join(dir, 'localconfig.vdf')) || ''), 'UserLocalConfigStore', 'Software', 'Valve', 'Steam', 'apps') || {};
  const stats = {};
  for (const [id, a] of Object.entries(apps)) {
    if (typeof a !== 'object') continue;
    stats[id] = {
      playtime: +pick(a, 'playtime') || 0, // minutes
      playtime2wks: +pick(a, 'Playtime2wks') || 0,
      lastPlayed: (+pick(a, 'LastPlayed') || 0) * 1000,
    };
  }
  return stats;
}

// Shown as the "connected account" on the Platforms page (no Steam sign-in needed, read from a local file)
function steamAccount(steamPath) {
  const users = parseVdf(readSafe(path.join(steamPath, 'config', 'loginusers.vdf')) || '').users || {};
  const list = Object.entries(users);
  const [id, u] = list.find(([, x]) => pick(x, 'MostRecent') === '1') || list[0] || [];
  return u ? { name: pick(u, 'PersonaName'), id: /^\d{17}$/.test(id) ? id : null } : null; // id: SteamID64, for the optional Web API
}

// What is in Steam's library folders on this PC, also games that are still downloading
function steamManifests(steamPath) {
  const vdf = readSafe(path.join(steamPath, 'steamapps', 'libraryfolders.vdf'));
  const listed = Object.values((vdf && pick(parseVdf(vdf), 'libraryfolders')) || {}).map((l) => l.path).filter(Boolean);
  const out = [];
  for (const lib of listed.length ? listed : [steamPath]) {
    const dir = path.join(lib, 'steamapps');
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => /^appmanifest_\d+\.acf$/.test(f)); } catch { continue; }
    for (const f of files) {
      const st = parseVdf(readSafe(path.join(dir, f)) || '').AppState;
      if (st?.appid) out.push({ id: String(st.appid), name: st.name || '', dir: path.join(dir, 'common', st.installdir || ''), installed: !!(+st.StateFlags & 4) });
    }
  }
  return out;
}

// tool: installed, but not a game. It never becomes a card itself; merge() needs to know that it is there
function scanSteam(steamPath) {
  const stats = steamStats(steamPath);
  return steamManifests(steamPath).filter((m) => m.installed).map((m) => ({
    key: `steam:${m.id}`, name: m.name, source: 'steam', steamAppId: m.id, launch: `steam://rungameid/${m.id}`, installDir: m.dir, tool: NOT_A_GAME.test(m.name), ...stats[m.id],
  }));
}

// Steam games that are not on this PC. owned: [{ appId, name?, playtime, lastPlayed, family }], apps: what Steam says about them (metadata.js)
// family: not the account's own, only shared by its Steam family; games whose maker doesn't allow that are left out
function notInstalled(owned, manifests, apps) {
  const here = new Map(manifests.map((m) => [m.id, m.installed]));
  return owned.filter((x) => !here.get(x.appId) && !(x.family && apps[x.appId]?.share === false)).map((x) => ({
    id: x.appId, name: apps[x.appId]?.name || x.name || '', playtime: x.playtime, lastPlayed: x.lastPlayed, family: !!x.family, cover: apps[x.appId]?.cover || '', unfinished: here.has(x.appId), // Steam is downloading it, or stopped halfway
  })).filter((x) => x.name && apps[x.id]?.game !== false && !NOT_A_GAME.test(x.name));
}

// Achievements from the file behind Steam's own library page (no key or sign-in needed). Steam keeps the counts and
// about a dozen unlocked / locked ones there, and refreshes it when the game's page is opened in Steam.
function steamAchievements(steamPath, appId) {
  const dir = steamUserDir(steamPath);
  let a;
  try {
    const j = JSON.parse(readSafe(path.join(dir, 'librarycache', `${appId}.json`)));
    a = (Array.isArray(j) ? Object.fromEntries(j) : j).achievements.data;
  } catch { return null; }
  if (!a?.nTotal) return null;
  const item = (x) => ({
    name: x.strName || x.strID, text: x.strDescription || '', done: !!x.bAchieved, at: (x.rtUnlocked || 0) * 1000,
    rarity: Math.round((x.flAchieved || 0) * 10) / 10, icon: (String(x.strImage || '').match(/([0-9a-f]{40})\.jpg$/) || [])[1] || '',
  });
  return {
    done: a.nAchieved || 0, total: a.nTotal,
    unlocked: (a.vecHighlight || []).filter((x) => x.bAchieved).map(item).sort((x, y) => y.at - x.at),
    locked: (a.vecUnachieved || []).filter((x) => !x.bHidden).map(item).sort((x, y) => y.rarity - x.rarity),
  };
}

// Steam also keeps the artwork of the whole library on this PC (for newer games in a hashed subfolder)
function steamArt(steamPath, appId) {
  const kinds = { 'library_hero.jpg': 'hero', 'library_600x900.jpg': 'cover', 'library_capsule.jpg': 'cover', 'logo.png': 'logo' };
  const out = {};
  const look = (dir, deep) => {
    let list = [];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.isDirectory()) { if (deep) look(path.join(dir, e.name), false); } else if (kinds[e.name]) out[kinds[e.name]] ||= path.join(dir, e.name);
    }
  };
  look(path.join(steamPath, 'appcache', 'librarycache', String(appId)), true);
  return out;
}

// ---------- Epic ----------
function scanEpic(manifestDir = path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')) {
  let files = [];
  try { files = fs.readdirSync(manifestDir).filter((f) => f.endsWith('.item')); } catch { return []; }
  const games = [];
  for (const f of files) {
    let m;
    try { m = JSON.parse(readSafe(path.join(manifestDir, f))); } catch { continue; }
    if (!m || !m.AppName || m.bIsIncompleteInstall) continue; // incomplete: still downloading
    games.push({
      key: `epic:${m.AppName}`,
      name: m.DisplayName || m.AppName,
      source: 'epic',
      launch: `com.epicgames.launcher://apps/${m.CatalogNamespace}%3A${m.CatalogItemId}%3A${m.AppName}?action=launch&silent=true`,
      installDir: m.InstallLocation,
      iconPath: m.InstallLocation && m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : undefined,
      tool: !(m.AppCategories || []).includes('games'),
    });
  }
  return games;
}

// ---------- Xbox / EA / Ubisoft / GOG and uninstall entries: Windows registry ----------
// Uses Windows' own "reg export" tool instead of PowerShell: the output is a UTF-16 file, so
// non-ASCII characters and ™ survive, and antivirus software sees no hidden/encoded commands.

// .reg file text -> { "HKEY_...\\Key": { ValueName: value } } (string, expandable string and dword values)
function parseReg(text) {
  const out = {};
  let cur = null;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (line.startsWith('[') && line.endsWith(']')) { cur = out[line.slice(1, -1)] = {}; continue; }
    if (!cur || !line) continue;
    while (/^(@|"(?:[^"\\]|\\.)*")=hex/.test(line) && line.endsWith('\\') && i + 1 < lines.length) line = line.slice(0, -1) + lines[++i].trim();
    const m = line.match(/^(?:"((?:[^"\\]|\\.)*)"|(@))=(.*)$/);
    if (!m) continue;
    const name = m[2] ? '' : m[1].replace(/\\(.)/g, '$1');
    const v = m[3];
    if (v.startsWith('"')) cur[name] = v.slice(1, -1).replace(/\\(.)/g, '$1');
    else if (v.startsWith('hex(2):')) cur[name] = Buffer.from(v.slice(7).split(',').filter(Boolean).map((h) => parseInt(h, 16))).toString('utf16le').replace(/\0+$/, '');
    else if (v.startsWith('dword:')) cur[name] = parseInt(v.slice(6), 16);
  }
  return out;
}

async function regExport(key) {
  const file = path.join(os.tmpdir(), `ludora-${process.pid}-${Math.random().toString(36).slice(2)}.reg`);
  try {
    await run('reg', ['export', key, file, '/y']);
    return parseReg(fs.readFileSync(file).toString('utf16le'));
  } catch {
    return {}; // key doesn't exist (e.g. GOG not installed)
  } finally {
    fs.rm(file, { force: true }, () => {}); // antivirus may still hold the file: that must not stop the scan
  }
}

const subkeys = (tree, root) => Object.entries(tree)
  .filter(([k]) => k.toLowerCase().startsWith(root.toLowerCase() + '\\') && !k.slice(root.length + 1).includes('\\'))
  .map(([k, v]) => ({ id: k.slice(root.length + 1), ...v }));

const UNINSTALL_KEYS = [
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
  'HKEY_CURRENT_USER\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall',
];
async function readUninstallEntries() {
  const trees = await Promise.all(UNINSTALL_KEYS.map(regExport));
  return trees.flatMap((tree, i) => subkeys(tree, UNINSTALL_KEYS[i]))
    .filter((e) => e.DisplayName && e.UninstallString)
    .map((e) => ({ name: e.DisplayName, dir: e.InstallLocation || '', icon: e.DisplayIcon || '', uninstall: e.UninstallString }));
}

// Xbox / Microsoft Store: package registry + MicrosoftGame.config in the package folder (only games have it)
const XBOX_KEY = 'HKEY_CURRENT_USER\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\Repository\\Packages';
const iconFile = (s) => String(s || '').replace(/"/g, '').replace(/,-?\d+$/, '').trim() || undefined; // "C:\x.exe",0 -> C:\x.exe
const xmlText = (s) => String(s).replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, d, h, n) => (n ? { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[n.toLowerCase()] : String.fromCodePoint(d ? +d : parseInt(h, 16))));

const packageId = (p) => String(p.PackageID || p.id).split('_'); // Name_Version_Arch_ResourceId_PublisherId
const packageFamily = (p) => `${packageId(p)[0]}_${packageId(p).pop()}`;

function xboxFromPackages(packages) {
  const games = [];
  for (const p of packages) {
    const root = p.PackageRootFolder;
    const cfg = root && readSafe(path.join(root, 'MicrosoftGame.config'));
    if (!cfg) continue;
    const manifest = readSafe(path.join(root, 'AppxManifest.xml')) || '';
    const attr = (xml, re) => { const m = xml.match(re); return m ? xmlText(m[1]) : undefined; };
    games.push({
      name: attr(cfg, /DefaultDisplayName="([^"]+)"/) || p.DisplayName,
      pkg: packageId(p)[0],
      family: packageFamily(p),
      appId: attr(manifest, /<Application[^>]*\sId="([^"]+)"/),
      dir: root,
      exe: attr(cfg, /<Executable[^>]*\sName="([^"]+)"/),
    });
  }
  return games;
}

async function readLaunchers() {
  const [uninstall, packages, ubi, gog] = await Promise.all([
    readUninstallEntries(),
    regExport(XBOX_KEY).then((t) => subkeys(t, XBOX_KEY)),
    regExport('HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs').then((t) => subkeys(t, 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Ubisoft\\Launcher\\Installs')),
    regExport('HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games').then((t) => subkeys(t, 'HKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\GOG.com\\Games')),
  ]);
  return {
    xbox: xboxFromPackages(packages),
    apps: packages.map(packageFamily),
    ea: uninstall.filter((e) => /EAInstaller/i.test(e.uninstall)).map((e) => ({ name: e.name, dir: e.dir, icon: e.icon })),
    ubi: ubi.map((x) => ({ id: x.id, dir: x.InstallDir })),
    gog: gog.map((x) => ({ id: x.id, name: pick(x, 'gameName'), dir: pick(x, 'path'), exe: pick(x, 'exe') })),
    uninstall,
  };
}

const cleanDir = (p) => (p ? path.resolve(String(p).replace(/"/g, '').split(',')[0].trim()).toLowerCase().replace(/[\\/]+$/, '') : '');

// safe(dir): is the folder too broad (like C:\Program Files) — tracker.safeDir is passed in
function matchUninstall(entries, g, safe) {
  const dir = cleanDir(g.installDir);
  const n = norm(g.name);
  return entries.find((e) => dir && cleanDir(e.dir) === dir)
    || entries.find((e) => n && norm(e.name) === n)
    || (dir && safe(dir) ? entries.find((e) => cleanDir(e.icon).startsWith(dir + '\\')) : null)
    || null;
}

// No registry entry: look for an uninstaller like unins000.exe / uninstall.exe in the game folder (at most 1 subfolder deep)
function findUninstallerExe(dir) {
  const re = /^(unins\d*|uninstall(er)?|uninst)\.exe$/i;
  const look = (d, depth) => {
    let list = [];
    try { list = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    const hit = list.find((x) => x.isFile() && re.test(x.name));
    if (hit) return path.join(d, hit.name);
    if (depth > 0) for (const x of list) if (x.isDirectory()) { const r = look(path.join(d, x.name), depth - 1); if (r) return r; }
    return null;
  };
  return dir ? look(dir, 1) : null;
}

const exists = (p) => { try { return !!p && fs.existsSync(p); } catch { return false; } };

// Codes Battle.net's own "launch" command takes, by the ID in the game's uninstall entry
const BNET = {
  wow: 'WoW', wow_classic: 'WoWC', diablo3: 'D3', fenris: 'Fen', osi: 'OSI', anbs: 'ANBS', s1: 'S1', s2: 'S2', w3: 'W3', hs_beta: 'WTCG', heroes: 'Hero', prometheus: 'Pro', rtro: 'RTRO',
  gryphon: 'GRY', viper: 'VIPR', odin: 'ODIN', lazarus: 'LAZR', zeus: 'ZEUS', fore: 'FORE', auks: 'AUKS', pinta: 'PNTA', wlby: 'WLBY', aris: 'ARIS', scorpio: 'SCOR', arkansas: 'ARK', libra: 'LBRA', aqua: 'AQUA',
};

// Riot, Battle.net and Rockstar offer no list of installed games, but each game's uninstall entry names it.
// Games are started the way the launchers' own shortcuts do it: launcher exe + arguments.
function fromUninstall(entries, has = exists) {
  const launcher = (name, file) => { const e = entries.find((x) => x.name.trim() === name && x.dir); const p = e && path.join(e.dir, file); return p && has(p) ? p : null; };
  const bnet = launcher('Battle.net', 'Battle.net.exe');
  const rockstar = launcher('Rockstar Games Launcher', 'Launcher.exe');
  const games = [];
  for (const e of entries) {
    const name = e.name.replace(/[™®©]/g, '').trim();
    const installDir = e.dir ? path.normalize(e.dir) : undefined;
    const riot = e.uninstall.match(/^"?([^"]+RiotClientServices\.exe)"?\s+--uninstall-product=(\S+)\s+--uninstall-patchline=(\S+)/i);
    if (riot && has(riot[1])) {
      games.push({ key: `riot:${riot[2]}.${riot[3]}`, name, source: 'riot', launch: path.normalize(riot[1]), args: [`--launch-product=${riot[2]}`, `--launch-patchline=${riot[3]}`], installDir, iconPath: iconFile(e.icon) });
      continue;
    }
    const uid = e.uninstall.match(/Battle\.net.*--uid=(\S+)/i)?.[1].toLowerCase();
    if (uid && bnet && installDir) {
      const code = BNET[uid] || BNET[Object.keys(BNET).sort((a, b) => b.length - a.length).find((k) => uid.startsWith(`${k}_`))];
      games.push({ key: `bnet:${uid}`, name, source: 'bnet', launch: bnet, args: [code ? `--exec=launch ${code}` : `--game=${uid}`], installDir, iconPath: iconFile(e.icon) }); // unknown game: open its page in Battle.net
      continue;
    }
    const title = e.uninstall.match(/Rockstar Games\\Launcher\\.*-uninstall=(\S+)/i)?.[1];
    if (title && title !== 'launcher' && rockstar && installDir) {
      games.push({ key: `rockstar:${title}`, name, source: 'rockstar', launch: rockstar, args: ['-launchTitleInFolder', installDir], installDir, iconPath: iconFile(e.icon) });
      continue;
    }
    const roblox = /RobloxPlayerInstaller\.exe/i.test(e.uninstall) && installDir && path.join(installDir, 'RobloxPlayerBeta.exe');
    if (roblox && has(roblox)) games.push({ key: 'file:roblox', name: 'Roblox', source: 'shortcut', launch: roblox, installDir, iconPath: iconFile(e.icon) });
  }
  return games;
}

// How GOG itself starts a game: DOSBox and ScummVM classics need arguments, their exe alone opens an empty emulator
function gogTask(id, dir) {
  try {
    const t = JSON.parse(readSafe(path.join(dir, `goggame-${id}.info`))).playTasks.find((x) => x.isPrimary && x.path && x.type !== 'URLTask');
    return { launch: path.join(dir, t.path), args: t.arguments || undefined, cwd: path.join(dir, t.workingDir || '') };
  } catch { return null; }
}

function fromLaunchers(raw, has = exists) {
  const list = (x) => [].concat(x || []);
  const games = [];
  for (const x of list(raw.xbox)) {
    if (!x.family || !x.appId) continue;
    const name = x.name && !/^ms-resource:/i.test(x.name) ? x.name : String(x.pkg || x.family).split('.').pop();
    games.push({
      key: `xbox:${x.family}`, name, source: 'xbox',
      launch: `shell:AppsFolder\\${x.family}!${x.appId}`,
      installDir: x.dir, iconPath: x.exe ? path.join(x.dir, x.exe) : undefined,
    });
  }
  for (const family of list(raw.apps)) games.push({ key: `xbox:${family}`, tool: true });
  for (const x of list(raw.ea)) {
    const exe = String(x.icon || '').replace(/"/g, '').split(',')[0].trim();
    if (!x.name || !/\.exe$/i.test(exe) || !has(exe)) continue;
    games.push({ key: `ea:${norm(x.name)}`, name: x.name, source: 'ea', launch: exe, installDir: x.dir, iconPath: exe });
  }
  for (const x of list(raw.ubi)) {
    if (!x.id || !has(x.dir)) continue;
    games.push({ key: `ubisoft:${x.id}`, name: path.basename(x.dir.replace(/[\\/]+$/, '')), source: 'ubisoft', launch: `uplay://launch/${x.id}/0`, installDir: x.dir });
  }
  for (const x of list(raw.gog)) {
    if (!x.name || !has(x.exe)) continue;
    const task = gogTask(x.id, x.dir || '');
    games.push({ key: `gog:${x.id}`, name: x.name, source: 'gog', launch: x.exe, ...(task?.args && has(task.launch) ? task : {}), installDir: x.dir, iconPath: x.exe });
  }
  return [...games, ...fromUninstall(list(raw.uninstall), has)];
}

// EA, Ubisoft and Rockstar also list games that were bought on Steam or Epic: only the store's own entry stays
function dropCopies(games) {
  const stores = games.filter((g) => ['steam', 'epic', 'xbox', 'gog'].includes(g.source) && g.installDir).map((g) => cleanDir(g.installDir));
  return games.filter((g) => {
    if (!['ea', 'ubisoft', 'rockstar'].includes(g.source) || !g.installDir) return true;
    const dir = cleanDir(g.installDir);
    return !stores.some((d) => dir === d || dir.startsWith(d + '\\'));
  });
}

// ---------- games the user added: extra folders and single files (games without a launcher) ----------
const ADDABLE = ['.lnk', '.url', '.exe', '.bat', '.cmd'];

const baseName = (file) => path.basename(file, path.extname(file));

// "Hollow Knight\\hollow_knight.exe" and "Foo\\game.exe" are better named after the folder, "Foo-Win64-Shipping.exe" is just Foo
function niceName(file) {
  const base = baseName(file);
  if (!['.exe', '.bat', '.cmd'].includes(path.extname(file).toLowerCase())) return base;
  const name = base.replace(/[-_ ]?(win(32|64)([-_ ]?shipping)?|x64|x86)$/i, '') || base;
  const dirs = path.dirname(file).split(/[\\/]/).filter((d) => d && !/^(bin(aries)?|win(32|64)?|x64|x86|system|release|build)$/i.test(d) && !/:$/.test(d));
  const generic = /^(game|start|play|main|run|app|client|launch(er)?|nw|boot)$/i.test(name);
  return dirs.findLast((d) => norm(d) === norm(name)) || (generic && dirs.pop()) || name;
}

// What a store's own shortcut opens. It tells whether the store still has that game
const STORE_LINKS = {
  steam: /^steam:\/\/rungameid\/(\d{1,10})(?!\d)/i, // longer numbers are programs added to Steam by hand, without a record of their own
  epic: /^com\.epicgames\.launcher:\/\/apps\/(?:[^?]*%3A)?([^?%]+)\?/i, // older shortcuts only have the last part
  ubisoft: /^uplay:\/\/launch\/(\d+)/i,
  riot: /--launch-product=(\S+) --launch-patchline=(\S+)/i,
  gog: /\/gameId=(\d+)/i,
  xbox: /(?:^|AppsFolder\\)([^\\/!\s]+)!/i,
};
function storeKey(link) {
  for (const [store, re] of Object.entries(STORE_LINKS)) { const m = link.match(re); if (m) return `${store}:${m.slice(1).join('.')}`; }
}

// readLink(file) -> { target, args, icon, appUserModelId } ; shell.readShortcutLink in Electron
function readItem(file, readLink) {
  const ext = path.extname(file).toLowerCase();
  const item = { name: niceName(file), launch: file, file };
  if (ext === '.url') {
    const txt = readSafe(file) || '';
    const url = (txt.match(/^URL=(.+)$/m) || [])[1]?.trim() || '';
    item.iconPath = (txt.match(/^IconFile=(.+)$/m) || [])[1]?.trim();
    const steam = url.match(/^steam:\/\/rungameid\/(\d+)/i);
    if (steam) item.steamAppId = steam[1];
    item.store = storeKey(url);
  } else if (ext === '.lnk') {
    try {
      const l = readLink(file);
      item.target = l.target || undefined;
      item.store = storeKey(l.target ? `${l.target} ${l.args || ''}` : l.appUserModelId || ''); // Xbox/Store shortcuts have no target, only an app ID
      item.iconPath = (l.icon && fs.existsSync(l.icon) ? l.icon : undefined) || item.target;
    } catch { /* store shortcuts have no target; they are opened through the shortcut itself */ }
  } else {
    item.target = file;
    item.iconPath = file;
  }
  return item;
}

function scanFolder(dir, readLink) {
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return []; }
  return files.filter((f) => ['.lnk', '.url', '.exe'].includes(path.extname(f).toLowerCase())).map((f) => readItem(path.join(dir, f), readLink));
}

const inside = (child, parent) => {
  if (!child || !parent) return false;
  const rel = path.relative(parent.toLowerCase(), child.toLowerCase());
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};

// A shortcut in an extra folder that belongs to an already found game merges with it; otherwise it becomes its own game.
// If what it opens was uninstalled, only the shortcut is left (it.left): that is not a game any more.
function merge(folderItems, platformGames) {
  const here = new Set(platformGames.map((g) => g.key));
  const readable = platformGames.some((g) => g.key.startsWith('xbox:')); // every Windows has store apps; none: the registry couldn't be read, so a missing game says nothing
  const games = platformGames.filter((g) => !g.tool);
  const byKey = new Map(games.map((g) => [g.key, { ...g }]));
  for (const it of folderItems) {
    it.left = it.gone || (!!it.store && readable && !here.has(it.store));
    if (it.left) continue;
    let key = byKey.has(it.store) || /^epic:/.test(it.store) ? it.store : it.steamAppId ? `steam:${it.steamAppId}` : null;
    if (!key && it.target) key = games.find((g) => inside(it.target, g.installDir))?.key;
    // Xbox/Store shortcuts have no target; if a game with the same name exists, it's that one
    if (!key) key = games.find((g) => norm(g.name) === norm(it.name))?.key;
    if (key && byKey.has(key)) continue; // the launcher's own data is more accurate
    key ||= `file:${norm(it.added || !it.file ? it.name : baseName(it.file))}`; // folder games keep the key older versions gave them: their playtime is stored under it
    if (byKey.has(key) && !it.added) continue;
    byKey.set(key, {
      key, name: it.name, source: 'shortcut', steamAppId: it.steamAppId, launch: it.launch, exe: it.target,
      iconPath: it.iconPath, installDir: it.target ? path.dirname(it.target) : undefined, shortcut: it.file, added: it.added,
    });
  }
  return [...byKey.values()];
}

// Everything the launchers know. The slow part (about 0.3 s), so the app runs it in a worker thread (scan-worker.js).
async function scanPlatforms() {
  const [steamPath, launchers] = await Promise.all([findSteamPath(), readLaunchers()]);
  return dropCopies([...scanSteam(steamPath), ...scanEpic(), ...fromLaunchers(launchers)]);
}

// true: not there, false: there, null: no answer. A network drive that is off takes 20 seconds to answer, the library doesn't wait for that
const missing = (p) => Promise.race([
  fs.promises.access(p).then(() => false, (e) => e.code === 'ENOENT'),
  new Promise((r) => { setTimeout(r, 2000, null).unref(); }),
]);

// folders: extra folders; files: single games the user added; off: platforms that are switched off
// -> games, left: shortcuts whose game was uninstalled
async function combine({ folders = [], files = [], off = [] }, platform, readLink) {
  const items = [
    ...folders.flatMap((d) => scanFolder(d, readLink)),
    ...files.filter((f) => fs.existsSync(f)).map((f) => ({ ...readItem(f, readLink), added: f })),
  ];
  const drives = {}; // each is asked once. A program only counts as deleted if its drive is connected
  await Promise.all(items.filter((it) => it.target).map(async (it) => {
    const { root } = path.parse(it.target);
    it.gone = await (drives[root] ??= missing(root)) === false && await missing(it.target) === true;
  }));
  const games = hideOff(merge(items, platform), off);
  return { games, left: items.filter((it) => it.left).map((it) => it.file) };
}

// Disabled platforms are filtered AFTER merging: otherwise a Steam/Epic shortcut in an extra folder
// (e.g. Fortnite.url) would bring the same game back as a "shortcut".
const hideOff = (games, off) => games.filter((g) => g.added || !off.includes(g.key.split(':')[0]));

module.exports = {
  SOURCES, ADDABLE, norm, parseVdf, parseReg,
  findSteamPath, steamUserDir, steamAccount, steamStats, steamAchievements, steamArt, steamManifests, scanSteam, notInstalled,
  eaAppPath, scanEpic, xboxFromPackages, fromLaunchers, fromUninstall, dropCopies,
  niceName, scanFolder, merge, hideOff, scanPlatforms, combine,
  readUninstallEntries, matchUninstall, findUninstallerExe,
};
