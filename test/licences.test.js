const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { licensedApps, randomBytes } = require('../src/licences');

const ME = 12345;
const FRIEND = 777;

// Protocol Buffers: a number or a nested message
const varint = (n) => { const out = []; do { out.push((n % 128) + (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n); return Buffer.from(out); };
const number = (field, n) => Buffer.concat([varint(field * 8), varint(n)]);
const block = (field, b) => Buffer.concat([varint(field * 8 + 2), varint(b.length), b]);
const licence = (id, owner, flags = 0) => block(2, Buffer.concat([number(1, id), Buffer.from([3 * 8 + 5, 1, 2, 3, 4]), number(7, flags), block(8, Buffer.from('TR')), number(12, owner)]));

// Binary VDF
const text = (s) => Buffer.from(`${s}\0`);
const int32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const map = (key, ...parts) => Buffer.concat([Buffer.from([0]), text(key), ...parts, Buffer.from([8])]);
const pack = (id, ...apps) => Buffer.concat([int32(id), Buffer.alloc(32), map(String(id), Buffer.from([2]), text('packageid'), int32(id), Buffer.from([1]), text('name'), text('x'), Buffer.from([7]), text('time'), Buffer.alloc(8), map('appids', ...apps.map((a, i) => Buffer.concat([Buffer.from([2]), text(String(i)), int32(a)])))), Buffer.from([8])]);

function steam(t, licences, { account = ME, magic = 0x06565528, result = 1 } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ludora-licences-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const user = path.join(dir, 'userdata', String(account), 'config');
  fs.mkdirSync(user, { recursive: true });
  fs.mkdirSync(path.join(dir, 'appcache'));
  fs.writeFileSync(path.join(user, 'localconfig.vdf'), '');
  const next = randomBytes(account | 0);
  fs.writeFileSync(path.join(user, 'licensecache'), Buffer.concat([number(1, result), ...licences, Buffer.alloc(4)]).map((b) => b ^ next()));
  fs.writeFileSync(path.join(dir, 'appcache', 'packageinfo.vdf'), Buffer.concat([int32(magic), int32(1), pack(10, 100), pack(20, 200, 201), pack(30, 300), pack(40, 100, 400), int32(0xffffffff)]));
  return dir;
}

test('the numbers Steam scrambles its licence list with', () => {
  const next = randomBytes(12345);
  assert.deepStrictEqual(Array.from({ length: 8 }, next), [84, 79, 100, 72, 46, 79, 37, 69]);
});

test('own games and the ones of the Steam family; expired and cancelled licences do not count', (t) => {
  const list = [licence(10, ME), licence(20, FRIEND, 0x4000), licence(30, ME, 0x208), licence(40, FRIEND, 0x4000), licence(99, ME)];
  const apps = [['100', true], ['200', false], ['201', false], ['400', false]]; // 100 is in both: it is the account's own
  assert.deepStrictEqual([...licensedApps(steam(t, list))], apps);
  assert.deepStrictEqual([...licensedApps(steam(t, [...list].reverse()))].sort(), apps);
  assert.deepStrictEqual([...licensedApps(steam(t, [licence(10, 4000000000), licence(30, ME)], { account: 4000000000 }))], [['100', true], ['300', false]]); // a number above 2^31
});

test('unknown or damaged files give no answer instead of a wrong one', (t) => {
  assert.strictEqual(licensedApps(steam(t, [licence(10, ME)], { magic: 0x06565529 })), null);
  assert.strictEqual(licensedApps(steam(t, [licence(10, ME)], { result: 2 })), null);
  assert.strictEqual(licensedApps(steam(t, [])), null);
  const dir = steam(t, [licence(10, ME)]);
  const file = path.join(dir, 'userdata', String(ME), 'config', 'licensecache');
  fs.renameSync(path.join(dir, 'userdata', String(ME)), path.join(dir, 'userdata', '54321')); // scrambled for someone else
  assert.strictEqual(licensedApps(dir), null);
  fs.renameSync(path.join(dir, 'userdata', '54321'), path.join(dir, 'userdata', String(ME)));
  for (const cut of [0, 3, 9]) { fs.writeFileSync(file, fs.readFileSync(file).subarray(0, cut)); assert.strictEqual(licensedApps(dir), null, `${cut} bytes`); }
  assert.strictEqual(licensedApps(path.join(dir, 'nothing here')), null);
});
