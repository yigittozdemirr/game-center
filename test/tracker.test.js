const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastYear, matchRunning, safeDir, minutesSince, dayOf, parseTasklist, listExes } = require('../src/tracker');

test("exe names are read from tasklist output", () => {
  const out = '"System Idle Process","0","Services","0","8 K"\r\n"FortniteClient-Win64-Shipping.exe","4120","Console","1","2.100.000 K"\r\n';
  assert.deepEqual([...parseTasklist(out + out.replace('4120', '4121'))], [['system idle process', [0, 0]], ['fortniteclient-win64-shipping.exe', [4120, 4121]]]);
});

test("a game counts as running if a running exe is in the game's exe list", () => {
  const names = new Set(['fortniteclient-win64-shipping.exe', 'explorer.exe']);
  const games = [
    { key: 'epic:Fortnite', exes: new Set(['fortniteclient-win64-shipping.exe', 'fortnitelauncher.exe']) },
    { key: 'ea:bf1', exes: new Set(['bf1.exe']) },
  ];
  assert.deepEqual(matchRunning(names, games), ['epic:Fortnite']);
});

test("if two games share an exe name, the most recently launched one wins", () => {
  const names = new Set(['game.exe']);
  const games = [{ key: 'eski', exes: new Set(['game.exe']) }, { key: 'yeni', exes: new Set(['game.exe']) }];
  const rank = (k) => ({ eski: 100, yeni: 200 })[k];
  assert.deepEqual(matchRunning(names, games, rank), ['yeni']);
});

test("exe names in the game folder are listed, common helpers excluded", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gce-'));
  fs.mkdirSync(path.join(dir, 'Binaries', 'Win64'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Binaries', 'Win64', 'MyGame-Win64-Shipping.exe'), '');
  fs.writeFileSync(path.join(dir, 'UnityCrashHandler64.exe'), '');
  fs.writeFileSync(path.join(dir, 'readme.txt'), '');
  assert.deepEqual([...await listExes(dir)], ['mygame-win64-shipping.exe']);
  assert.equal((await listExes('C:\\Windows')).size, 0); // broad folders are not scanned
  // a bundled Python or Java also runs for other programs: it only counts if the folder has nothing better
  fs.writeFileSync(path.join(dir, 'python.exe'), '');
  assert.deepEqual([...await listExes(dir)], ['mygame-win64-shipping.exe']);
  const java = fs.mkdtempSync(path.join(os.tmpdir(), 'gce-'));
  fs.writeFileSync(path.join(java, 'javaw.exe'), '');
  assert.deepEqual([...await listExes(java)], ['javaw.exe']);
});

test("drive roots and system folders are not scanned", () => {
  assert.equal(safeDir('C:\\'), null);
  assert.equal(safeDir('C:\\Program Files'), null);
  assert.equal(safeDir('C:\\Users\\Someone'), null);
  assert.equal(safeDir('C:\\Windows\\System32'), null);
  assert.equal(safeDir('C:\\Games\\Metaphor'), 'c:\\games\\metaphor\\');
});

test("last 2 weeks of playtime are summed from the daily log", () => {
  const now = Date.now();
  const days = { [dayOf(now)]: 30 * 60000, [dayOf(now - 3 * 864e5)]: 90 * 60000, '2000-01-01': 999 * 60000 };
  assert.equal(minutesSince(days, now - 13 * 864e5), 120);
});

test('launcher helpers shipped inside game folders are not treated as the game', () => {
  const { isHelper } = require('../src/tracker');
  for (const n of ['epicwebhelper.exe', 'steamwebhelper.exe', 'crashreportclient.exe', 'uninstallhelper-win64-shipping.exe', 'easyanticheat_eos_setup.exe']) assert.ok(isHelper(n), n);
  for (const n of ['fortniteclient-win64-shipping.exe', 'bf1.exe', 'stardew valley.exe']) assert.ok(!isHelper(n), n);
});

test("a process is looked up without listing every program", () => {
  const { alive } = require('../src/tracker');
  assert.ok(alive(process.pid));
  assert.ok(!alive(999996)); // Windows process IDs are multiples of 4
});

test("the chart gets the last days in minutes", () => {
  const { lastDays } = require('../src/tracker');
  const now = Date.now();
  assert.deepEqual(lastDays({ [dayOf(now)]: 90 * 60000, [dayOf(now - 864e5)]: 1000, [dayOf(now - 20 * 864e5)]: 60 * 60000 }, 14), { [dayOf(now)]: 90 });
  assert.deepEqual(lastDays(undefined), {});
});

test('the last 12 months: days of all games together, longest streak, most played game', () => {
  const day = (ago) => dayOf(new Date().setHours(12, 0, 0, 0) - ago * 864e5);
  const h = 3600000;
  const y = lastYear([
    { name: 'A', days: { [day(0)]: h, [day(1)]: h, [day(364)]: 2 * h, [day(365)]: 50 * h } }, // the last one is too long ago
    { name: 'B', days: { [day(1)]: h, [day(2)]: 4 * h, [day(3)]: 1000 } }, // a second is not "played"
    { name: undefined, days: { [day(10)]: 9 * h } }, // a removed game Ludora has no name for: its days count
    { name: 'C' },
  ]);
  assert.deepEqual(y.days, { [day(0)]: 60, [day(1)]: 120, [day(2)]: 240, [day(364)]: 120, [day(10)]: 540 });
  assert.equal(y.streak, 3);
  assert.deepEqual(y.top, { name: 'B', minutes: 300 });
  assert.deepEqual(lastYear([]), { days: {}, streak: 0, top: null });
});
