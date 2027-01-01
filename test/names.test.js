const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { sameGame, steamGenres } = require('../src/metadata');
const { esc, fold, sameName, ICONS } = require('../renderer/common');

test('a Steam page is only taken if it is the same game', () => {
  for (const [a, b] of [['The Witcher 3', 'The Witcher 3: Wild Hunt'], ['Control', 'CONTROL Ultimate Edition'], ['Metaphor ReFantazio', 'Metaphor: ReFantazio'], ['Skyrim Special Edition', 'Skyrim'], ['Battlefield 1', 'Battlefield™ 1 Revolution Edition']]) assert.ok(sameGame(a, b), a + ' = ' + b);
  for (const [a, b] of [['Minecraft', 'Minecraft Dungeons II'], ['Metro', 'Metro Simulator 2'], ['Hades', 'Hades II'], ['Control', 'Control Center'], ['Hades', 'Hades: Original Soundtrack'], ['原神', 'Hades'], ['', 'Hades']]) assert.ok(!sameGame(a, b), a + ' is not ' + b);
});

test('genres from Wikipedia get the names Steam uses', () => {
  assert.deepEqual(steamGenres(['Aksiyon-rol yapma oyunu', 'Souls benzeri oyun', 'Hayatta kalma-korku oyunu', 'Dark fantasy video game'], 'tr'), ['Aksiyon', 'RYO']);
  assert.deepEqual(steamGenres(['Massively multiplayer online role-playing game', 'Sports video game'], 'en'), ['RPG', 'Sports', 'Massively Multiplayer']);
  assert.deepEqual(steamGenres(['Yarış oyunu'], 'tr'), ['Yarış']);
  assert.deepEqual(steamGenres(['Bulmaca oyunu', 'Transport'], 'tr'), ['Bulmaca', 'Transport']);
});

test('a hidden game is only found by its whole name', () => {
  for (const [name, q] of [['Red Dead Redemption 2', 'red dead redemption 2'], ['Mafia: Definitive Edition', ' mafia definitive edition '], ['Tom Clancy’s Rainbow Six® Siege', "tom clancy's rainbow six siege"], ['İnside', 'inside'], ['原神', '原神']]) assert.ok(sameName(name, q), q);
  for (const [name, q] of [['Red Dead Redemption 2', 'red dead redemption'], ['Portal 2', 'portal'], ['Portal', ''], ['™', '®'], ['Hades', 'hades ii']]) assert.ok(!sameName(name, q), q);
});

test('every icon the pages ask for exists', () => {
  const dir = path.join(__dirname, '../renderer');
  const used = ['app.js', 'mobile/mobile.js'].flatMap((f) => [...fs.readFileSync(path.join(dir, f), 'utf8').matchAll(/icon\(([^()]*)\)/g)]).flatMap((m) => [...m[1].replace(/^.*\?/, '').matchAll(/'(\w+)'/g)].map((x) => x[1]));
  assert.ok(used.length > 30);
  assert.deepEqual([...new Set(used)].filter((x) => !ICONS[x]), []);
});

test('search ignores capitals, accents and the Turkish i', () => {
  for (const [q, name] of [['omori', 'OMORI'], ['OMORI', 'Omori'], ['illusion', 'ILLUSION'], ['sehir', 'Şehir Işıkları'], ['ISIK', 'Şehir Işıkları'], ['istanbul', 'İSTANBUL'], ['pokemon', 'Pokémon']]) assert.ok(fold(name).includes(fold(q)), q + ' finds ' + name);
  assert.ok(!fold('Hades').includes(fold('portal')));
  assert.equal(esc('<b a="1">&\'</b>'), '&lt;b a=&quot;1&quot;&gt;&amp;&#39;&lt;/b&gt;');
});

test("Electron's Notification class stays out: its Start menu shortcut puts Electron's icon on the taskbar", () => {
  const dir = path.join(__dirname, '../src');
  for (const f of fs.readdirSync(dir)) assert.doesNotMatch(fs.readFileSync(path.join(dir, f), 'utf8'), /new Notification\(/, f);
});
