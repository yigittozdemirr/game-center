// Which games the Steam account may play: its own and the ones its Steam family shares with it.
// Steam keeps the answer in two files on this PC, so no key, sign-in or request is needed:
//   userdata/<account>/config/licensecache   the account's licences, each for one "package"; scrambled with the account number
//   appcache/packageinfo.vdf                 the games in each package
// Neither is documented. If one looks different than expected the answer is null, and the caller does without it.
const fs = require('fs');
const path = require('path');
const { steamUserDir } = require('./scanner');

const GONE = 0x8 | 0x10 | 0x20; // licence flags: expired, cancelled by the user, cancelled by Steam

// The random numbers the file is scrambled with, 32-126 each: the generator of Valve's Source engine (Park-Miller with a shuffle table)
function randomBytes(seed) {
  let n = Math.abs(seed) || 1;
  const step = () => { n = (n * 16807) % 0x7fffffff; return n; };
  for (let i = 0; i < 8; i++) step();
  const table = Array.from({ length: 32 }, step).reverse();
  const last = 0x7fffffff - (0x80000000 % 95); // higher numbers are skipped, so that all 95 results are equally likely
  let out = table[0];
  return () => {
    do {
      const i = out >>> 26;
      step();
      out = table[i];
      table[i] = n;
    } while (out > last);
    return 32 + (out % 95);
  };
}

// Protocol Buffers message -> [[field number, number or Buffer], ...]
function fields(b) {
  const out = [];
  let at = 0;
  const number = () => {
    let v = 0;
    for (let shift = 0; ; shift += 7) {
      if (at >= b.length) throw new Error('cut off');
      const byte = b[at++];
      v += (byte & 127) * 2 ** shift;
      if (byte < 128) return v;
    }
  };
  while (at < b.length) {
    const tag = number();
    const kind = tag % 8;
    let value = null;
    if (kind === 0) value = number();
    else {
      const size = { 1: 8, 2: 0, 5: 4 }[kind] ?? NaN;
      const length = kind === 2 ? number() : size;
      if (!(at + length <= b.length)) throw new Error('not a message');
      value = b.subarray(at, at += length);
    }
    out.push([Math.floor(tag / 8), value]);
  }
  return out;
}

// -> [{ 1: package, 7: flags, 12: account number of the owner, ... }]
function readLicences(file, account) {
  const data = fs.readFileSync(file);
  const next = randomBytes(account | 0);
  for (let i = 0; i < data.length; i++) data[i] ^= next();
  const [[first, result], ...rest] = fields(data.subarray(0, -4)); // the last 4 bytes are a checksum
  if (first !== 1 || result !== 1) throw new Error('unknown format');
  return rest.filter(([f]) => f === 2).map(([, licence]) => Object.fromEntries(fields(licence)));
}

// Binary VDF -> object
function readVdf(b, pos) {
  const text = () => { const from = pos.at; pos.at = b.indexOf(0, from) + 1; if (!pos.at) throw new Error('cut off'); return b.toString('utf8', from, pos.at - 1); };
  const out = {};
  for (;;) {
    const kind = b.readUInt8(pos.at++);
    if (kind === 8) return out;
    const key = text();
    if (kind === 0) out[key] = readVdf(b, pos);
    else if (kind === 1) out[key] = text();
    else if (kind === 2) { out[key] = b.readInt32LE(pos.at); pos.at += 4; } else if (kind === 7) pos.at += 8;
    else throw new Error('unknown format');
  }
}

// -> Map(package -> [game numbers])
function readPackages(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32LE(0) !== 0x06565528) throw new Error('unknown format');
  const packages = new Map();
  const pos = { at: 8 };
  for (;;) {
    const id = b.readUInt32LE(pos.at);
    if (id === 0xffffffff) return packages;
    pos.at += 36; // its number, checksum (20), change number (4) and access token (8)
    packages.set(id, Object.values(Object.values(readVdf(b, pos))[0]?.appids || {}));
  }
}

// -> Map(game number -> true: the account's own, false: only through the family), or null
function licensedApps(steamPath) {
  try {
    const dir = steamUserDir(steamPath);
    const account = Number(path.basename(path.dirname(dir)));
    const packages = readPackages(path.join(steamPath, 'appcache', 'packageinfo.vdf'));
    const apps = new Map();
    for (const { 1: id, 7: flags, 12: owner = account } of readLicences(path.join(dir, 'licensecache'), account)) {
      if (flags & GONE) continue;
      for (const app of packages.get(id) || []) apps.set(String(app), apps.get(String(app)) || owner === account);
    }
    return apps.size ? apps : null;
  } catch { return null; }
}

module.exports = { licensedApps, randomBytes };
