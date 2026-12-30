const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { fetchSteamImages } = require('../src/metadata');

const jpeg = new Uint8Array(2000);
jpeg.set([0xff, 0xd8]);
const image = { ok: true, status: 200, arrayBuffer: async () => jpeg.buffer };
const webPage = { ok: true, status: 200, arrayBuffer: async () => Buffer.from('<html>'.repeat(500)).buffer };
const missing = { ok: false, status: 404 };
const listed = (assets) => ({ ok: true, status: 200, json: async () => ({ response: { store_items: [{ assets: { asset_url_format: 'steam/apps/1/${FILENAME}?t=5', ...assets } }] } }) });

async function run(t, answer) {
  const real = global.fetch;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ludora-covers-'));
  t.after(() => { global.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); });
  const asked = [];
  global.fetch = async (url) => { asked.push(String(url)); return answer(String(url)); };
  return { out: await fetchSteamImages('1', dir, {}), asked };
}

test('a game with art at the fixed address needs no asset list', async (t) => {
  const { out, asked } = await run(t, () => image);
  assert.ok(out.cover && out.hero && out.logo);
  assert.ok(!asked.some((u) => u.includes('GetItems')));
});

test('a newer game gets its portrait cover from the asset list', async (t) => {
  const { out, asked } = await run(t, (u) => {
    if (u.includes('GetItems')) return listed({ library_capsule_2x: 'abc/library_600x900_2x.jpg' });
    return u.includes('/abc/library_600x900_2x.jpg?t=5') ? image : missing;
  });
  assert.ok(fs.existsSync(out.cover));
  assert.strictEqual(out.hero, undefined);
  assert.strictEqual(asked.filter((u) => u.includes('GetItems')).length, 1); // asked once for cover and banner
});

test("no library art at all: the store's portrait picture is used, and a failing list isn't an error", async (t) => {
  const a = await run(t, (u) => (u.includes('GetItems') ? listed({ hero_capsule: 'def/hero_capsule.jpg' }) : u.includes('/def/hero_capsule.jpg') ? image : missing));
  assert.ok(a.out.cover);
  const b = await run(t, (u) => { if (u.includes('GetItems')) throw new Error('offline'); return missing; });
  assert.deepStrictEqual(b.out, {});
});

test('a link to a web page is not saved as a picture', async (t) => {
  const { out } = await run(t, (u) => (u.includes('GetItems') ? listed({}) : webPage));
  assert.deepStrictEqual(out, {});
});
