const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { isNewer, pickUpdate, downloadUpdate } = require('../src/updater');

test('versions are compared numerically', () => {
  assert.ok(isNewer('1.2.0', '1.1.0'));
  assert.ok(isNewer('1.10.0', '1.9.2'));
  assert.ok(!isNewer('1.1.0', '1.1.0'));
  assert.ok(!isNewer('1.0.9', '1.1.0'));
});

test('only a newer installer from this repository is offered', () => {
  const asset = (o = {}) => ({ name: 'Ludora-Setup-1.6.0.exe', size: 5, digest: 'sha256:' + 'AB'.repeat(32), browser_download_url: 'https://github.com/yigittozdemirr/game-center/releases/download/v1.6.0/Ludora-Setup-1.6.0.exe', ...o });
  const rel = (a, tag = 'v1.6.0') => ({ tag_name: tag, body: 'notes', assets: [{ name: 'GameCenter-Setup-1.6.0.exe' }, a] });
  assert.deepStrictEqual(pickUpdate(rel(asset()), '1.5.1'), { version: '1.6.0', notes: 'notes', url: asset().browser_download_url, size: 5, sha256: 'ab'.repeat(32) });
  assert.ok(pickUpdate(rel(asset({ browser_download_url: asset().browser_download_url.replace('game-center', 'ludora') })), '1.5.1'));
  assert.strictEqual(pickUpdate(rel(asset({ digest: null })), '1.5.1').sha256, null);
  assert.strictEqual(pickUpdate(rel(asset()), '1.6.0'), null);
  assert.strictEqual(pickUpdate(rel(asset({ browser_download_url: 'https://github.com/someone/else/releases/download/v1.6.0/Ludora-Setup-1.6.0.exe' })), '1.5.1'), null);
  assert.strictEqual(pickUpdate(rel(asset({ name: 'evil.exe' })), '1.5.1'), null);
  assert.strictEqual(pickUpdate({}, '1.5.1'), null);
});

test('a download is checked and a bad one is thrown away; a disk error is an error, not a crash', async (t) => {
  const body = crypto.randomBytes(300000);
  const server = http.createServer((_q, res) => res.end(body)).listen(0);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ludora-upd-'));
  t.after(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${server.address().port}/x.exe`;
  const sha256 = crypto.createHash('sha256').update(body).digest('hex');
  const file = path.join(dir, 'x.exe');
  const seen = [];
  await downloadUpdate({ url, size: body.length, sha256 }, file, (p) => seen.push(p));
  assert.ok(fs.readFileSync(file).equals(body));
  assert.strictEqual(seen.at(-1), 1);
  await assert.rejects(downloadUpdate({ url, size: body.length, sha256: '0'.repeat(64) }, file), { message: 'E_DOWNLOAD' });
  assert.ok(!fs.existsSync(file));
  await assert.rejects(downloadUpdate({ url, size: body.length + 1, sha256: null }, file), { message: 'E_DOWNLOAD' });
  await assert.rejects(downloadUpdate({ url, size: body.length, sha256 }, path.join(dir, 'missing', 'x.exe')), { code: 'ENOENT' });
});
