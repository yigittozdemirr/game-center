const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  parseVdf, scanFolder, merge, norm, fromLaunchers, fromUninstall, dropCopies, niceName, combine, steamStats, steamArt, steamAchievements, scanEpic, hideOff,
  steamManifests, scanSteam, notInstalled,
} = require('../src/scanner');

test("a disabled platform's games don't come back through shortcuts in extra folders", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gco-'));
  fs.writeFileSync(path.join(dir, 'Fortnite.url'), '[InternetShortcut]\nURL=com.epicgames.launcher://apps/fn%3Aabc%3AFortnite?action=launch&silent=true\n');
  fs.writeFileSync(path.join(dir, 'Stardew.url'), '[InternetShortcut]\nURL=steam://rungameid/413150\n');
  fs.writeFileSync(path.join(dir, 'OMORI.exe'), '');
  const items = scanFolder(dir, () => ({}));
  const platform = [
    { key: 'epic:Fortnite', name: 'Fortnite', source: 'epic', launch: 'x' },
    { key: 'steam:413150', name: 'Stardew Valley', source: 'steam', launch: 'y' },
  ];
  const keys = (off) => hideOff(merge(items, platform), off).map((g) => g.key).sort();
  assert.deepEqual(keys(['epic']), ['file:omori', 'steam:413150']);
  assert.deepEqual(keys(['steam', 'epic']), ['file:omori']);
});
const { palette } = require('../src/metadata');

test("parseVdf reads nested blocks and escapes", () => {
  const v = parseVdf('"libraryfolders"\n{\n "0"\n {\n  "path"  "C:\\\\Steam"\n  "apps" { "413150" "1" }\n }\n}');
  assert.equal(v.libraryfolders['0'].path, 'C:\\Steam');
  assert.deepEqual(v.libraryfolders['0'].apps, { 413150: '1' });
});

test("norm strips special characters", () => {
  assert.equal(norm('Battlefield™ 1'), norm('Battlefield 1'));
  assert.equal(norm('Metaphor: ReFantazio'), norm('Metaphor ReFantazio'));
});

test("shortcuts are read and merged with Steam/Epic games", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-'));
  fs.writeFileSync(path.join(dir, 'Stardew.url'), '[InternetShortcut]\nURL=steam://rungameid/413150\nIconFile=C:\\x.ico\n');
  fs.writeFileSync(path.join(dir, 'Fortnite.url'), '[InternetShortcut]\nURL=com.epicgames.launcher://apps/fn%3Aabc%3AFortnite?action=launch&silent=true\n');
  fs.writeFileSync(path.join(dir, 'GTA IV.lnk'), '');
  fs.writeFileSync(path.join(dir, 'Persona.lnk'), '');
  fs.writeFileSync(path.join(dir, 'desktop.ini'), '');
  const readLink = (f) => {
    if (f.includes('GTA')) return { target: 'C:\\Steam\\steamapps\\common\\Grand Theft Auto IV\\GTAIV\\PlayGTAIV.exe' };
    throw new Error('no target');
  };
  const items = scanFolder(dir, readLink);
  assert.equal(items.length, 4);

  const platform = [
    { key: 'steam:413150', name: 'Stardew Valley', source: 'steam', steamAppId: '413150', launch: 'steam://rungameid/413150', installDir: 'C:\\Steam\\steamapps\\common\\Stardew Valley' },
    { key: 'steam:12210', name: 'Grand Theft Auto IV: The Complete Edition', source: 'steam', steamAppId: '12210', launch: 'steam://rungameid/12210', installDir: 'C:\\Steam\\steamapps\\common\\Grand Theft Auto IV' },
    { key: 'epic:Fortnite', name: 'Fortnite', source: 'epic', launch: 'com.epicgames.launcher://x', installDir: 'C:\\Epic\\Fortnite' },
    { key: 'steam:999', name: 'Steam Only', source: 'steam', steamAppId: '999', launch: 'steam://rungameid/999', installDir: 'C:\\Steam\\steamapps\\common\\X' },
  ];
  const all = merge(items, platform);
  const by = Object.fromEntries(all.map((g) => [g.key, g]));
  assert.equal(all.length, 5); // 4 platform games + Persona
  assert.equal(by['steam:413150'].name, 'Stardew Valley'); // launcher data wins, no duplicate
  assert.equal(by['steam:12210'].launch, 'steam://rungameid/12210'); // matched by install folder
  assert.equal(by['epic:Fortnite'].source, 'epic');
  assert.equal(by['file:persona'].source, 'shortcut');
  // a shortcut without a target merges with the platform game of the same name (no duplicate card)
  const xbox = [{ key: 'xbox:p', name: 'Persona', source: 'xbox', launch: 'shell:AppsFolder\\p!a' }];
  assert.deepEqual(merge(items.filter((i) => i.name === 'Persona'), xbox).map((g) => g.key), ['xbox:p']);
  assert.match(by['file:persona'].launch, /Persona\.lnk$/);
});

test("Xbox / EA / Ubisoft / GOG records become games", () => {
  const has = (p) => !p.includes('missing');
  const games = fromLaunchers({
    xbox: { name: 'Persona 5 Royal', pkg: 'SEGA.P5R', family: 'SEGA.P5R_abc', appId: 'P5R', dir: 'C:\\XboxGames\\P5R', exe: 'P5R.exe' }, // a single item may not come as an array
    ea: [
      { name: 'Battlefield™ 1', dir: 'C:\\EA\\BF1\\', icon: '"C:\\EA\\BF1\\bf1.exe"' },
      { name: 'Removed', dir: 'C:\\EA\\X\\', icon: '"C:\\missing\\x.exe"' },
    ],
    ubi: [{ id: '635', dir: 'C:\\Ubisoft\\Far Cry 3\\' }],
    gog: [],
  }, has);
  const by = Object.fromEntries(games.map((g) => [g.key, g]));
  assert.equal(games.length, 3);
  assert.equal(by['xbox:SEGA.P5R_abc'].launch, 'shell:AppsFolder\\SEGA.P5R_abc!P5R');
  assert.equal(by['ea:battlefield1'].launch, 'C:\\EA\\BF1\\bf1.exe');
  assert.equal(by['ubisoft:635'].name, 'Far Cry 3');
  assert.equal(by['ubisoft:635'].launch, 'uplay://launch/635/0');
});

test("Steam playtime is read from localconfig.vdf", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gcs-'));
  fs.mkdirSync(path.join(root, 'userdata', '42', 'config'), { recursive: true });
  fs.writeFileSync(path.join(root, 'userdata', '42', 'config', 'localconfig.vdf'),
    '"UserLocalConfigStore" { "Software" { "valve" { "Steam" { "apps" { "413150" { "LastPlayed" "1700000000" "Playtime" "1302" "Playtime2wks" "850" } } } } } }');
  assert.deepEqual(steamStats(root)['413150'], { playtime: 1302, playtime2wks: 850, lastPlayed: 1700000000000 });
});

test("palette finds the dominant color", () => {
  const w = 4, h = 4, buf = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h * 4; i += 4) { buf[i] = 20; buf[i + 1] = 30; buf[i + 2] = 230; buf[i + 3] = 255; } // BGRA: red
  const p = palette(buf, w, h);
  assert.equal(p.primary, '#e61e14');
});

const tmp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ludora-scan-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test('names in other scripts stay different games', () => {
  assert.equal(new Set(['原神', '崩坏', 'Ведьмак 3', 'Ведьмак 2'].map(norm)).size, 4);
  assert.equal(norm('Pokémon Café'), 'pokemoncafe');
});

test('added files get a readable name; folder games keep the key their playtime is stored under', async (t) => {
  assert.equal(niceName('D:\\Hollow Knight\\hollow_knight.exe'), 'Hollow Knight');
  assert.equal(niceName('D:\\Some Game\\bin\\win64\\game.exe'), 'Some Game');
  assert.equal(niceName('D:\\Foo\\Binaries\\Win64\\Foo-Win64-Shipping.exe'), 'Foo');
  assert.equal(niceName('D:\\Oyunlar\\OMORI.exe'), 'OMORI');
  assert.equal(niceName('D:\\x\\My Game.lnk'), 'My Game');
  const dir = path.join(tmp(t), 'Cool Game');
  fs.mkdirSync(dir);
  const exe = path.join(dir, 'Game-Win64-Shipping.exe');
  fs.writeFileSync(exe, '');
  assert.equal((await combine({ folders: [dir] }, [], () => ({}))).games[0].key, 'file:gamewin64shipping');
  const { games: [added] } = await combine({ files: [exe, path.join(dir, 'deleted.exe')], off: ['steam'] }, [], () => ({}));
  assert.deepEqual([added.key, added.name, added.added], ['file:coolgame', 'Cool Game', exe]);
});

test('Riot, Battle.net, Rockstar and Roblox games are found by their uninstall entries', () => {
  const entries = [
    { name: 'League of Legends', dir: 'C:/Riot Games/League of Legends', icon: 'C:\\ProgramData\\lol.ico', uninstall: '"C:\\Riot Games\\Riot Client\\RiotClientServices.exe" --uninstall-product=league_of_legends --uninstall-patchline=live' },
    { name: 'Battle.net', dir: 'C:\\Battle.net', icon: '', uninstall: 'x' },
    { name: 'Overwatch', dir: 'C:\\Overwatch', icon: '', uninstall: '"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --lang=enUS --uid=prometheus --displayname="Overwatch"' },
    { name: 'New Game', dir: 'C:\\New', icon: '', uninstall: '"C:\\ProgramData\\Battle.net\\Agent\\Blizzard Uninstaller.exe" --lang=enUS --uid=brandnew --displayname="New Game"' },
    { name: 'Rockstar Games Launcher', dir: 'C:\\RGL', icon: '', uninstall: '"C:\\RGL\\uninstall.exe" -uninstall=launcher' },
    { name: 'Grand Theft Auto V', dir: 'C:\\GTAV', icon: '', uninstall: '"C:\\Program Files\\Rockstar Games\\Launcher\\Launcher.exe" -enableFullMode -uninstall=gta5' },
    { name: 'Roblox Player', dir: 'C:\\Roblox', icon: '"C:\\Roblox\\RobloxPlayerBeta.exe",0', uninstall: '"C:\\Roblox\\RobloxPlayerInstaller.exe" -uninstall' },
    { name: 'Some Editor', dir: 'C:\\Editor', icon: '', uninstall: 'C:\\Editor\\unins000.exe' },
  ];
  const by = Object.fromEntries(fromUninstall(entries, () => true).map((g) => [g.key, g]));
  assert.deepEqual(Object.keys(by), ['riot:league_of_legends.live', 'bnet:prometheus', 'bnet:brandnew', 'rockstar:gta5', 'file:roblox']);
  assert.deepEqual(by['riot:league_of_legends.live'].args, ['--launch-product=league_of_legends', '--launch-patchline=live']);
  assert.deepEqual(by['bnet:prometheus'].args, ['--exec=launch Pro']);
  assert.deepEqual(by['bnet:brandnew'].args, ['--game=brandnew']); // unknown to us: its page opens in Battle.net
  assert.deepEqual(by['rockstar:gta5'].args, ['-launchTitleInFolder', 'C:\\GTAV']);
  assert.equal(by['file:roblox'].launch, 'C:\\Roblox\\RobloxPlayerBeta.exe');
  assert.deepEqual(fromUninstall(entries, () => false), []); // leftovers of a removed launcher
});

test('a Steam game that another launcher also lists appears once', () => {
  const g = (source, installDir) => ({ key: source + installDir, source, installDir });
  const list = [g('steam', 'D:\\Steam\\common\\Anno 1800'), g('ubisoft', 'D:/Steam/common/Anno 1800/'), g('ubisoft', 'D:\\Ubi\\Rayman'), g('ea', 'D:\\Steam\\common\\Anno 18')];
  assert.deepEqual(dropCopies(list).map((x) => x.source), ['steam', 'ubisoft', 'ea']);
});

test('a GOG classic starts through its emulator with the right arguments', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'goggame-7.info'), JSON.stringify({ playTasks: [{ path: 'manual.pdf' }, { isPrimary: true, path: 'DOSBOX\\dosbox.exe', arguments: '-conf "..\\d.conf"', workingDir: 'DOSBOX' }] }));
  const [g] = fromLaunchers({ gog: { id: '7', name: 'Old Game', dir, exe: path.join(dir, 'DOSBOX', 'dosbox.exe') } }, () => true);
  assert.deepEqual([g.launch, g.args, g.cwd], [path.join(dir, 'DOSBOX', 'dosbox.exe'), '-conf "..\\d.conf"', path.join(dir, 'DOSBOX')]);
});

test("Steam's own files on this PC give artwork and achievements; a game still downloading in Epic is skipped", (t) => {
  const steam = tmp(t);
  const art = path.join(steam, 'appcache', 'librarycache', '10');
  fs.mkdirSync(path.join(art, 'abc'), { recursive: true });
  fs.writeFileSync(path.join(art, 'logo.png'), '');
  fs.writeFileSync(path.join(art, 'abc', 'library_capsule.jpg'), '');
  assert.deepEqual(steamArt(steam, 10), { logo: path.join(art, 'logo.png'), cover: path.join(art, 'abc', 'library_capsule.jpg') });
  assert.deepEqual(steamArt(steam, 11), {});
  const user = path.join(steam, 'userdata', '1', 'config');
  fs.mkdirSync(path.join(user, 'librarycache'), { recursive: true });
  fs.writeFileSync(path.join(user, 'localconfig.vdf'), '');
  const ach = { nAchieved: 1, nTotal: 3, vecHighlight: [{ strName: 'First', bAchieved: true, rtUnlocked: 5, strImage: `https://x/${'a'.repeat(40)}.jpg` }], vecUnachieved: [{ strName: 'Rare', flAchieved: 2.04 }, { strName: 'Common', flAchieved: 60 }, { strName: 'Secret', bHidden: true, flAchieved: 90 }] };
  fs.writeFileSync(path.join(user, 'librarycache', '10.json'), JSON.stringify([['achievements', { data: ach }]]));
  const a = steamAchievements(steam, 10);
  assert.deepEqual([a.done, a.total, a.unlocked[0].at, a.unlocked[0].icon.length, a.locked.map((x) => x.name)], [1, 3, 5000, 40, ['Common', 'Rare']]);
  assert.equal(steamAchievements(steam, 11), null);
  const epic = path.join(steam, 'epic');
  fs.mkdirSync(epic);
  for (const [n, more] of [['Done', {}], ['Loading', { bIsIncompleteInstall: true }], ['Tool', { AppCategories: ['software'] }]]) fs.writeFileSync(path.join(epic, n + '.item'), JSON.stringify({ AppName: n, AppCategories: ['games'], ...more }));
  assert.deepEqual(scanEpic(epic).map((g) => [g.name, g.tool]), [['Done', false], ['Tool', true]]);
});

test('Steam games that are not on this PC: installed ones, tools and software are left out', (t) => {
  const steam = tmp(t);
  const apps = path.join(steam, 'steamapps');
  fs.mkdirSync(apps);
  const manifest = (id, name, flags) => fs.writeFileSync(path.join(apps, `appmanifest_${id}.acf`), `"AppState"\n{\n "appid" "${id}"\n "name" "${name}"\n "StateFlags" "${flags}"\n "installdir" "${name}"\n}`);
  manifest(1, 'Installed', 4);
  manifest(2, 'Waiting for an update', 6);
  manifest(3, 'Downloading', 1026);
  const here = steamManifests(steam);
  assert.deepEqual(here.map((m) => [m.id, m.installed]), [['1', true], ['2', true], ['3', false]]);
  manifest(431960, 'Wallpaper Engine', 4);
  assert.deepEqual(scanSteam(steam).map((g) => [g.key, g.tool]), [['steam:1', false], ['steam:2', false], ['steam:431960', true]]);
  assert.deepEqual(merge([], scanSteam(steam)).map((g) => g.key), ['steam:1', 'steam:2']);

  const owned = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].map((appId) => ({ appId, playtime: +appId, lastPlayed: 0, family: +appId > 8 }));
  owned[7].name = 'Name from the account';
  const known = { 3: { name: 'Downloading', game: true, cover: 'c3' }, 4: { name: 'Played before', game: true, cover: 'c4' }, 5: { name: 'Wallpaper maker', game: false }, 6: {}, 7: { name: 'Proton 9.0', game: true }, 9: { name: 'From the family', game: true, share: true }, 10: { name: 'Only for its owner', game: true, share: false } };
  assert.deepEqual(notInstalled(owned, here, known), [
    { id: '3', name: 'Downloading', playtime: 3, lastPlayed: 0, family: false, cover: 'c3', unfinished: true },
    { id: '4', name: 'Played before', playtime: 4, lastPlayed: 0, family: false, cover: 'c4', unfinished: false },
    { id: '8', name: 'Name from the account', playtime: 8, lastPlayed: 0, family: false, cover: '', unfinished: false },
    { id: '9', name: 'From the family', playtime: 9, lastPlayed: 0, family: true, cover: '', unfinished: false },
  ]);
});

// A shortcut that stays behind in a folder when its game is uninstalled
const WINDOWS = { key: 'xbox:Microsoft.WindowsCalculator_8wekyb3d8bbwe', tool: true }; // every Windows has store apps
const shortcuts = (t, files) => {
  const dir = tmp(t);
  for (const [name, url] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), typeof url === 'string' ? `[InternetShortcut]\r\nURL=${url}\r\n` : '');
  return { dir, readLink: (f) => files[path.basename(f)] };
};

test('the shortcut of an uninstalled game does not bring it back', async (t) => {
  const { dir, readLink } = shortcuts(t, {
    'Stardew Valley.url': 'steam://rungameid/413150',
    'Portal 2.url': 'steam://rungameid/620',
    'Fortnite.url': 'com.epicgames.launcher://apps/fn%3Aabc%3AFortnite?action=launch&silent=true',
    'Fortnite (old).url': 'com.epicgames.launcher://apps/Fortnite?action=launch&silent=true',
    'Far Cry 3.url': 'uplay://launch/46/0',
    'LoL.lnk': { target: process.execPath, args: '--launch-product=league_of_legends --launch-patchline=live' },
    'Witcher.lnk': { target: process.execPath /* the store's program, which stays */, args: '/command=runGame /gameId=1207664643 /path="C:\\GOG Games\\Witcher"' },
    'Persona.lnk': { target: '', appUserModelId: 'SEGA.P5R_abc!P5R' },
  });
  const all = [
    { key: 'steam:413150', name: 'Stardew Valley', source: 'steam' }, { key: 'steam:620', name: 'Portal 2', source: 'steam' }, { key: 'epic:Fortnite', name: 'Fortnite', source: 'epic' },
    { key: 'ubisoft:46', name: 'Far Cry 3', source: 'ubisoft' }, { key: 'riot:league_of_legends.live', name: 'League of Legends', source: 'riot' },
    { key: 'gog:1207664643', name: 'The Witcher', source: 'gog' }, { key: 'xbox:SEGA.P5R_abc', name: 'Persona 5 Royal', source: 'xbox' },
  ];
  const keys = async (platform) => (await combine({ folders: [dir] }, platform, readLink)).games.map((g) => g.key);
  assert.deepEqual(await keys([...all, WINDOWS]), all.map((g) => g.key)); // each shortcut is its store's game, whatever it is called
  for (const g of all) assert.deepEqual(await keys([...all.filter((x) => x !== g), WINDOWS]), all.filter((x) => x !== g).map((x) => x.key), `${g.key} is uninstalled`);
  assert.deepEqual(await keys([WINDOWS]), []);
  assert.equal((await keys([])).length, 7); // the registry could not be read: nothing is known, so nothing is hidden
});

test('a shortcut to a program is left out once the program is deleted', async (t) => {
  const dir = tmp(t);
  const exe = path.join(dir, 'Game', 'game.exe');
  fs.mkdirSync(path.dirname(exe));
  fs.writeFileSync(exe, '');
  const unused = [...'ZYXWVUTSRQPONMLKJIHGFE'].find((d) => !fs.existsSync(`${d}:\\`));
  const { dir: folder, readLink } = shortcuts(t, { 'Here.lnk': { target: exe }, 'Deleted.lnk': { target: path.join(dir, 'Gone', 'game.exe') }, 'Unplugged.lnk': { target: `${unused}:\\Games\\game.exe` } });
  const names = (r) => r.games.map((g) => g.name).sort();
  assert.deepEqual(names(await combine({ folders: [folder] }, [WINDOWS], readLink)), ['Here', 'Unplugged']); // a drive that is not connected comes back
  const added = await combine({ files: [path.join(folder, 'Here.lnk'), path.join(folder, 'Deleted.lnk')] }, [WINDOWS], readLink);
  assert.deepEqual([names(added), added.left], [['Here'], [path.join(folder, 'Deleted.lnk')]]);
});

test('shortcuts to things that are no store games stay', async (t) => {
  const { dir, readLink } = shortcuts(t, {
    'Wallpaper Engine.url': 'steam://rungameid/431960', // installed, but not a game
    'My Emulator.url': 'steam://rungameid/12345678901234567890', // added to Steam by hand: Steam keeps no record of it
    'Calculator.lnk': { target: '', appUserModelId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' },
    'Website.url': 'https://example.com/game',
    'Old link.lnk': { target: '' },
  });
  const r = await combine({ folders: [dir] }, [{ key: 'steam:431960', name: 'Wallpaper Engine', source: 'steam', tool: true }, WINDOWS], readLink);
  assert.deepEqual(r.games.map((g) => g.key).sort(), ['file:calculator', 'file:oldlink', 'file:website', 'steam:12345678901234567890', 'steam:431960']); // the keys their playtime is stored under
  assert.ok(r.games.every((g) => g.source === 'shortcut'));
});
