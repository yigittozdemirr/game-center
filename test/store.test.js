const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { KEEP, load, write, backups, saver, adopt, ownData, restore } = require('../src/store');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ludora-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'library.json');
}

test('a new user starts with the default, without a backup', (t) => {
  const file = setup(t);
  assert.deepStrictEqual(load(file, { games: {} }), { data: { games: {} }, restored: null });
  write(file, { games: { a: 1 } });
  assert.deepStrictEqual(load(file, {}), { data: { games: { a: 1 } }, restored: null });
  assert.strictEqual(backups(file).length, 0); // nothing existed before the first save
});

test('an unreadable library is replaced by the newest good copy and kept aside', (t) => {
  const file = setup(t);
  write(file, { games: { fortnite: { tracked: 4.2 } } });
  write(file, { games: { fortnite: { tracked: 4.3 } } }); // today's copy: the state before this change
  for (const broken of ['', '\0\0\0\0', '{"games":{"fortn', 'null', '[]']) {
    fs.writeFileSync(file, broken); // power cut, full disk...
    const r = load(file, { games: {} });
    assert.strictEqual(r.data.games.fortnite.tracked, 4.2, JSON.stringify(broken));
    assert.match(r.restored, /^\d{4}-\d\d-\d\d$/);
    assert.strictEqual(fs.readFileSync(`${file}.broken`, 'utf8'), broken);
  }
  fs.writeFileSync(backups(file)[0].file, 'x'); // the copy is broken too
  fs.writeFileSync(file, 'x');
  assert.deepStrictEqual(load(file, { games: {} }), { data: { games: {} }, restored: null });
});

test('one copy per day, the last days are kept, and a broken file never becomes a copy', (t) => {
  const file = setup(t);
  write(file, { n: 1 });
  const dir = path.join(path.dirname(file), 'backups');
  fs.mkdirSync(dir);
  for (let i = 1; i <= 12; i++) fs.writeFileSync(path.join(dir, `library-2020-01-${String(i).padStart(2, '0')}.json`), '{}');
  write(file, { n: 2 });
  write(file, { n: 3 });
  const list = backups(file);
  assert.strictEqual(list.length, KEEP);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(list[0].file, 'utf8')), { n: 1 }); // the first change of the day
  assert.strictEqual(list.at(-1).date, '2020-01-07');
  fs.rmSync(list[0].file);
  fs.writeFileSync(file, 'broken');
  write(file, { n: 4 });
  assert.notStrictEqual(backups(file)[0].date, list[0].date);
});

test('changes are written together, soonest deadline first, and a failed write is retried', async (t) => {
  const file = setup(t);
  let n = 0;
  let writes = 0;
  const s = saver(file, () => { writes++; return { n }; });
  for (n = 0; n < 500; n++) s.soon(20);
  s.soon(60000); // a later deadline must not postpone the save
  await new Promise((r) => setTimeout(r, 120));
  assert.strictEqual(writes, 1);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { n: 500 });
  s.flush();
  assert.strictEqual(writes, 1); // nothing pending
  s.soon(60000);
  s.flush(); // quitting
  assert.strictEqual(writes, 2);

  const errors = [];
  const bad = saver(path.join(file, 'x.json'), () => ({}), (e) => errors.push(e)); // "folder" is a file
  bad.now();
  assert.strictEqual(errors.length, 1);
  fs.rmSync(file);
  bad.flush(); // the retry was pending and works now
  assert.ok(fs.existsSync(path.join(file, 'x.json')));
});

test('playtime saved under an old, shortened key follows the game', () => {
  const games = { 'file:': { tracked: 5 }, 'file:3': { tracked: 7 }, 'file:hades': { tracked: 1 } };
  adopt(games, ['file:原神', 'file:崩坏', 'file:ведьмак3', 'file:hades', 'steam:1']);
  assert.deepStrictEqual(games, { 'file:原神': { tracked: 5 }, 'file:ведьмак3': { tracked: 7 }, 'file:hades': { tracked: 1 } });
  adopt(games, ['file:原神']); // nothing left to move
  assert.strictEqual(games['file:原神'].tracked, 5);
  const both = { 'file:3': { tracked: 7 } };
  adopt(both, ['file:3', 'file:ведьмак3']); // "3" is a game of its own
  assert.deepStrictEqual(both, { 'file:3': { tracked: 7 } });
});

test('a backup file holds what the user made and played, and nothing a damaged or prepared file adds', () => {
  const game = { custom: { name: 'My name', launch: 'C:\\x.exe', images: {}, steamAppId: '10' }, tracked: 5, lastPlayed: 6, playCount: 7, days: { '2026-12-29': 8 }, favorite: true, hidden: false, status: 'playing', collections: ['Co-op'] };
  assert.deepStrictEqual(ownData({ 'steam:1': { ...game, images: { cover: 'c.jpg' }, meta: { title: 'x' }, colors: {}, rev: 1 }, 'steam:2': { custom: {}, images: {} } }), { 'steam:1': game });
  const bad = { custom: { name: 5, launch: ['x'], steamAppId: '1; x', images: 'x', other: 1 }, tracked: '5', lastPlayed: null, days: { yesterday: 5 }, favorite: 'yes', status: 'x', collections: [5] };
  assert.deepStrictEqual(ownData({ 'steam:1': bad, 'steam:2': null, 'steam:3': [], '../x': game, x: game }), {});
});

test('restoring a backup never lowers playtime, and brings back the choices', () => {
  const games = {
    'steam:1': { custom: { launch: 'C:\\mod.exe', images: { hero: 'h' } }, images: { cover: 'c' }, meta: { title: 'x' }, tracked: 100, lastPlayed: 9, days: { a: 5, b: 1 }, favorite: false },
    'steam:2': { custom: {}, images: {}, tracked: 3 },
  };
  restore(games, { 'steam:1': { custom: { name: 'My name', images: { logo: 'l' } }, tracked: 40, lastPlayed: 20, days: { a: 2, b: 7, c: 4 }, favorite: true, status: 'completed' }, 'epic:3': { tracked: 8 } });
  assert.deepStrictEqual(games, {
    'steam:1': { custom: { launch: 'C:\\mod.exe', name: 'My name', images: { hero: 'h', logo: 'l' } }, images: { cover: 'c' }, meta: { title: 'x' }, tracked: 100, lastPlayed: 20, days: { a: 5, b: 7, c: 4 }, favorite: true, status: 'completed' },
    'steam:2': { custom: {}, images: {}, tracked: 3 },
    'epic:3': { custom: { images: {} }, images: {}, tracked: 8 },
  });
});
