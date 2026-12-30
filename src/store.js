// The library and settings on disk. They hold playtime nobody can recover, so a file is written next to the old one
// and swapped in, a copy is kept for each of the last days, and an unreadable file is replaced by the newest good copy.
const fs = require('fs');
const path = require('path');

const KEEP = 7; // daily copies per file
const day = () => new Date().toLocaleDateString('sv'); // local YYYY-MM-DD

function parse(file) {
  try {
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch { return null; }
}

const backupDir = (file) => path.join(path.dirname(file), 'backups');
function backups(file) {
  const re = new RegExp(`^${path.basename(file, '.json')}-(\\d{4}-\\d\\d-\\d\\d)\\.json$`);
  try { return fs.readdirSync(backupDir(file)).filter((f) => re.test(f)).sort().reverse().map((f) => ({ file: path.join(backupDir(file), f), date: f.match(re)[1] })); } catch { return []; }
}

// The file as it was before today's first change
function backup(file) {
  const to = path.join(backupDir(file), `${path.basename(file, '.json')}-${day()}.json`);
  if (fs.existsSync(to) || !parse(file)) return;
  fs.mkdirSync(backupDir(file), { recursive: true });
  fs.copyFileSync(file, to);
  for (const old of backups(file).slice(KEEP)) fs.rmSync(old.file, { force: true });
}

// -> { data, restored }: restored is the date of the copy used because the file itself was unreadable
function load(file, fallback) {
  const data = parse(file);
  if (data) return { data, restored: null };
  const copy = backups(file).map((b) => ({ data: parse(b.file), restored: b.date })).find((b) => b.data);
  if (fs.existsSync(file)) { try { fs.renameSync(file, `${file}.broken`); } catch { /* stays where it is */ } }
  return copy || { data: fallback, restored: null };
}

// data: object (saved as JSON) or Buffer
function write(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, Buffer.isBuffer(data) ? data : JSON.stringify(data), { flush: true }); // on the disk before the swap: a power cut can't leave an empty file
  if (!Buffer.isBuffer(data)) { try { backup(file); } catch { /* a missing copy must not stop saving */ } }
  fs.renameSync(tmp, file);
}

// Collects changes and writes them together (importing 1000 games used to rewrite the whole library 1000 times).
// A failed write (antivirus or a sync tool holding the file) is tried again.
function saver(file, get, onError = () => {}) {
  let timer = null;
  let due = 0;
  const now = () => {
    clearTimeout(timer);
    timer = null;
    try { write(file, get()); } catch (e) { onError(e); soon(5000); }
  };
  const soon = (ms = 1000) => {
    const at = Date.now() + ms;
    if (timer && due <= at) return;
    clearTimeout(timer);
    due = at;
    timer = setTimeout(now, ms);
  };
  return { now, soon, flush: () => { if (timer) now(); } };
}

// Names in other scripts used to lose their letters in the key ("file:原神" was just "file:"): what was saved under the old key moves to the game
function adopt(games, keys) {
  for (const key of keys) {
    const old = key.replace(/[^ -~]/g, '');
    if (old === key || !games[old] || games[key] || keys.includes(old)) continue;
    games[key] = games[old];
    delete games[old];
  }
}

// ---------- backup file made by the user ----------
// Of each game only what the user made or played; pictures and texts are downloaded again.
// The same rules check a file that comes back in: it may be damaged, or not made by Ludora at all.
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (o, rules) => Object.fromEntries(Object.entries(rules).filter(([k, ok]) => ok(o[k])).map(([k]) => [k, o[k]]));
const isText = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1000;
const CUSTOM = { name: isText, launch: isText, steamAppId: (v) => /^\d{1,10}$/.test(v), images: isObject };
const FIELDS = {
  tracked: Number.isFinite, lastPlayed: Number.isFinite, playCount: Number.isFinite,
  days: (v) => isObject(v) && Object.entries(v).every(([d, ms]) => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(ms)),
  favorite: (v) => typeof v === 'boolean', hidden: (v) => typeof v === 'boolean',
  status: (v) => ['playing', 'completed', 'backlog', 'dropped'].includes(v),
  collections: (v) => Array.isArray(v) && v.every(isText),
};
function ownData(games) {
  const out = {};
  for (const [key, s] of Object.entries(games)) {
    if (!/^[a-z]+:/.test(key) || !isObject(s)) continue;
    const own = only(s, FIELDS);
    const custom = only(s.custom || {}, CUSTOM);
    if (Object.keys(custom).length) own.custom = custom;
    if (Object.keys(own).length) out[key] = own;
  }
  return out;
}

// The choices in the backup win (favorite, status, name...), but playtime measured since then is never lost
function restore(games, saved) {
  for (const [key, b] of Object.entries(saved)) {
    const s = games[key] || {};
    const next = { images: {}, ...s, ...b, custom: { ...s.custom, ...b.custom, images: { ...s.custom?.images, ...b.custom?.images } } };
    for (const k of ['tracked', 'lastPlayed', 'playCount']) if (s[k] || b[k]) next[k] = Math.max(s[k] || 0, b[k] || 0);
    if (s.days && b.days) for (const [d, ms] of Object.entries(s.days)) next.days = { ...next.days, [d]: Math.max(b.days[d] || 0, ms) };
    games[key] = next;
  }
}

module.exports = { KEEP, parse, load, write, backup, backups, saver, adopt, ownData, restore };
