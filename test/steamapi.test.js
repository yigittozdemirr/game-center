const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fetchSteamPlaytimes, fetchSteamApps, fetchGridImages } = require('../src/metadata');
const { steamAccount } = require('../src/scanner');

const KEY = '0123456789ABCDEF0123456789ABCDEF';
const reply = (status, body) => async () => ({ status, ok: status < 400, json: async () => body });

test('Steam Web API: playtimes, bad key, private profile', async (t) => {
  const real = global.fetch;
  t.after(() => { global.fetch = real; });

  global.fetch = reply(200, { response: { game_count: 1, games: [{ appid: 12210, playtime_forever: 600, playtime_2weeks: 30, rtime_last_played: 1700000000 }] } });
  assert.deepStrictEqual(await fetchSteamPlaytimes(KEY, '76561197960265728'), [{ appId: '12210', playtime: 600, playtime2wks: 30, lastPlayed: 1700000000000 }]);

  global.fetch = reply(403, {});
  await assert.rejects(fetchSteamPlaytimes(KEY, '1'), (e) => e.message === 'E_STEAM_KEY' && !e.message.includes(KEY));

  global.fetch = reply(200, { response: {} }); // what Steam sends when "Game details" is private
  await assert.rejects(fetchSteamPlaytimes(KEY, '1'), { message: 'E_STEAM_PRIVATE' });

  global.fetch = async () => { throw new Error(`fetch failed https://api.steampowered.com/?key=${KEY}`); };
  await assert.rejects(fetchSteamPlaytimes(KEY, '1'), (e) => e.message === 'E_STEAM_API'); // the URL (and key) is never in the error
});

test('steamAccount returns the most recent user and its SteamID64', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ludora-steam-'));
  fs.mkdirSync(path.join(dir, 'config'));
  fs.writeFileSync(path.join(dir, 'config', 'loginusers.vdf'), `"users"
{
  "76561197960265729" { "AccountName" "a" "PersonaName" "Old" "MostRecent" "0" }
  "76561197960265730" { "AccountName" "b" "PersonaName" "Player" "MostRecent" "1" }
}`);
  assert.deepStrictEqual(steamAccount(dir), { name: 'Player', id: '76561197960265730' });
  fs.rmSync(dir, { recursive: true, force: true });
});

test("names, kinds and covers from Steam; what the store no longer has is asked elsewhere, and a failed answer is not remembered", async (t) => {
  const real = global.fetch;
  t.after(() => { global.fetch = real; });
  const CDN = 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps';
  const assets = { library_capsule: 'abc/library_600x900.jpg', asset_url_format: 'steam/apps/10/${FILENAME}?t=5' };
  const store = [
    { id: 10, name: 'Game', type: 0, assets, categories: { feature_categoryids: [2, 62] } }, { id: 11, name: 'Not for families', type: 0, categories: { feature_categoryids: [2] } }, { id: 12, name: 'Mod', type: 2 },
    { id: 20, name: 'Add-on', type: 4 }, { id: 21, name: 'Second edition', type: 14 }, { id: 30, success: 15, name: '' }, { id: 31, name: '' }, { id: 32, name: '' }, { id: 33, name: '' },
  ];
  const community = [{ appid: 21, name: 'Second edition', app_type: 1 }, { appid: 30, name: 'Old game', app_type: 1 }, { appid: 31, name: 'Game: Test Server', app_type: 1 }, { appid: 32, name: 'Some tool', app_type: 4 }, { appid: 33 }];
  const asked = [];
  const steam = (second) => async (url) => {
    asked.push(url);
    return url.includes('/IStoreBrowseService/') ? reply(200, { response: { store_items: store } })() : second();
  };
  global.fetch = steam(reply(200, { response: { apps: community } }));
  const apps = await fetchSteamApps(['10', '11', '12', '20', '21', '30', '31', '32', '33', '40']);
  assert.deepStrictEqual(apps[10], { name: 'Game', game: true, cover: `${CDN}/10/abc/library_600x900.jpg?t=5`, share: true });
  assert.deepStrictEqual(apps[30], { name: 'Old game', game: true, cover: `${CDN}/30/library_600x900.jpg`, share: undefined });
  assert.deepStrictEqual(Object.values(apps).filter((x) => x.game).map((x) => x.name), ['Game', 'Not for families', 'Mod', 'Second edition', 'Old game']);
  assert.strictEqual(apps[11].share, false);
  assert.deepStrictEqual([apps[33], apps[40]], [{}, undefined]); // 40: Steam didn't answer for it
  assert.match(asked[1], /GetApps\/v1\/\?appids\[0\]=21&appids\[1\]=30&appids\[2\]=31&appids\[3\]=32&appids\[4\]=33$/);

  global.fetch = steam(reply(500, {}));
  assert.deepStrictEqual(Object.keys(await fetchSteamApps(['10'])), ['10', '11', '12', '20']); // the unsure ones are asked for again next time
  global.fetch = reply(429, {});
  await assert.rejects(fetchSteamApps(['10']));
});

test('SteamGridDB: Steam number first, then the name; a wrong key says so', async (t) => {
  const real = global.fetch;
  t.after(() => { global.fetch = real; });
  const asked = [];
  const pic = { url: 'https://cdn2.steamgriddb.com/grid/a.png', thumb: 'https://cdn2.steamgriddb.com/thumb/a.jpg', score: 1 };
  const server = (answers) => async (url, { headers }) => {
    asked.push(decodeURIComponent(url.split('/v2/')[1]));
    assert.strictEqual(headers.Authorization, 'Bearer my-key');
    const [status, data] = answers.shift();
    return { status, ok: status < 400, json: async () => ({ success: true, data }) };
  };
  global.fetch = server([[200, [pic, { url: 'x' }]]]);
  assert.deepStrictEqual(await fetchGridImages('my-key', 'cover', 'Portal 2', '620'), [{ url: pic.url, thumb: pic.thumb }]);
  global.fetch = server([[404, null], [200, [{ id: 1, name: 'Hades II' }, { id: 2, name: 'Hades' }]], [200, [pic]]]);
  assert.strictEqual((await fetchGridImages('my-key', 'hero', 'Hades', '5')).length, 1);
  global.fetch = server([[200, []]]);
  assert.deepStrictEqual(await fetchGridImages('my-key', 'logo', 'Not a game'), []);
  assert.deepStrictEqual(asked, ['grids/steam/620?types=static&dimensions=600x900', 'heroes/steam/5?types=static', 'search/autocomplete/Hades', 'heroes/game/2?types=static', 'search/autocomplete/Not a game']);
  global.fetch = reply(401, {});
  await assert.rejects(fetchGridImages('my-key', 'cover', 'Hades'), { message: 'E_GRID_KEY' });
  global.fetch = async () => { throw new Error('offline'); };
  await assert.rejects(fetchGridImages('my-key', 'cover', 'Hades'), { message: 'E_GRID' });
});
