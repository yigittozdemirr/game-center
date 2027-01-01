// Info + images from the Steam store API, color palette from images.
const fs = require('fs');
const path = require('path');
const { norm } = require('./scanner');

const STORE = 'https://store.steampowered.com';
const ASSETS = 'https://shared.fastly.steamstatic.com/store_item_assets';
const CDN = `${ASSETS}/steam/apps`;

// Wikimedia asks programs to identify themselves (no personal data): 200 requests a minute with a web address in the name, 10 without
const WIKI_NAME = `Ludora/${require('../package.json').version} (https://github.com/yigittozdemirr/game-center)`;
const WIKI_HEADERS = { 'User-Agent': WIKI_NAME, 'Api-User-Agent': WIKI_NAME };

async function getJson(url, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

// ---------- Wikipedia / Wikidata: fallback for games not on Steam (no key needed) ----------
const WD = 'https://www.wikidata.org/w/api.php';
const VIDEO_GAME = 'Q7889';
const claimValues = (e, p) => (e.claims?.[p] || []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);

// Wikimedia temporarily blocks rapid bursts: requests go one by one with a short gap
let wikiGate = Promise.resolve();
function wikiGet(url) {
  const p = wikiGate.then(() => new Promise((r) => setTimeout(r, 350))).then(() => getJson(url, WIKI_HEADERS));
  wikiGate = p.catch(() => {});
  return p;
}

// Release date: "preferred" claim > earliest with day precision > earliest
function releaseClaim(e) {
  const cs = (e.claims?.P577 || []).filter((c) => c.mainsnak?.datavalue?.value?.time);
  const v = (c) => c.mainsnak.datavalue.value;
  const byTime = (a, b) => String(v(a).time).localeCompare(String(v(b).time));
  const pick = cs.find((c) => c.rank === 'preferred') || cs.filter((c) => v(c).precision >= 11).sort(byTime)[0] || cs.sort(byTime)[0];
  return pick && v(pick);
}

function wikiDate(v, lang) {
  if (!v?.time) return '';
  const [, y, m, d] = v.time.match(/^\+?(\d{4})-(\d{2})-(\d{2})/) || [];
  if (!y) return '';
  if (v.precision < 11 || m === '00' || d === '00') return y; // only the year is known
  return new Date(Date.UTC(+y, +m - 1, +d)).toLocaleDateString(lang === 'en' ? 'en-US' : 'tr-TR', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

async function wikiSummary(site, title) {
  try {
    return await wikiGet(`https://${site}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
  } catch { return null; }
}

// Finds the game on Wikidata as a "video game"; returns description (Turkish if available), genres, developer, publisher, release date and cover.
async function fetchWikiDetails(name, lang = 'tr') {
  const terms = [...new Set([name.replace(/ - /g, ': '), name])]; // ROM names use " - " where the title has ":"
  let hit = null;
  for (const term of terms) {
    const s = await wikiGet(`${WD}?action=wbsearchentities&search=${encodeURIComponent(term)}&language=en&uselang=en&type=item&limit=7&format=json`);
    const ids = (s.search || []).map((x) => x.id);
    if (!ids.length) continue;
    const ents = (await wikiGet(`${WD}?action=wbgetentities&ids=${ids.join('|')}&props=claims|sitelinks|labels&languages=en|tr&languagefallback=1&format=json`)).entities || {}; // fallback: many names are only stored once for all languages ("mul"), e.g. Roblox
    const n = norm(term);
    const games = ids.map((id) => ents[id]).filter((e) => e?.sitelinks?.enwiki && claimValues(e, 'P31').some((v) => v.id === VIDEO_GAME));
    const lab = (e) => norm(e.labels?.en?.value || '');
    // exact name first; otherwise a prefix match of similar length ("Fortnite" ≠ "Fortnite: Save the World")
    hit = games.find((e) => lab(e) === n)
      || games.find((e) => {
        const l = lab(e);
        return l && (l.startsWith(n) || n.startsWith(l)) && Math.min(l.length, n.length) / Math.max(l.length, n.length) >= 0.7;
      });
    if (hit) break;
  }
  if (!hit) return null;

  const ref = (p, max) => claimValues(hit, p).map((v) => v.id).filter(Boolean).slice(0, max);
  const genreIds = ref('P136', 4); const devIds = ref('P178', 2); const pubIds = ref('P123', 2);
  const all = [...genreIds, ...devIds, ...pubIds];
  const labels = all.length ? (await wikiGet(`${WD}?action=wbgetentities&ids=${all.join('|')}&props=labels&languages=tr|en&languagefallback=1&format=json`)).entities || {} : {};
  const label = (id) => labels[id]?.labels?.[lang === 'en' ? 'en' : 'tr']?.value || labels[id]?.labels?.en?.value;
  const cap = (s) => (s ? s.charAt(0).toLocaleUpperCase(lang === 'en' ? 'en' : 'tr') + s.slice(1) : s);

  const en = await wikiSummary('en', hit.sitelinks.enwiki.title);
  const tr = lang !== 'en' && hit.sitelinks.trwiki ? await wikiSummary('tr', hit.sitelinks.trwiki.title) : null;
  const release = releaseClaim(hit);
  return {
    source: 'wikipedia',
    lang,
    wikiTried: true,
    title: hit.labels?.en?.value || name,
    description: (tr?.extract || en?.extract || '').trim(),
    genres: genreIds.map(label).filter(Boolean).map(cap),
    developers: devIds.map(label).filter(Boolean),
    publishers: pubIds.map(label).filter(Boolean),
    releaseDate: wikiDate(release, lang),
    coverUrl: en?.originalimage?.source || en?.thumbnail?.source || '',
    wikiUrl: (tr || en)?.content_urls?.desktop?.page || '',
  };
}

// Same game under a longer title? Only a subtitle ("The Witcher 3" / "The Witcher 3: Wild Hunt") or an edition
// ("Control" / "CONTROL Ultimate Edition") may be added. "Minecraft" is not "Minecraft Dungeons II".
const EDITION = /^(the )?(complete|definitive|ultimate|deluxe|standard|gold|premium|enhanced|legacy|anniversary|legendary|special|goty|game of the year|remastered|director'?s cut|digital|[\w' ]+ edition)\b/i;
const EXTRA = /soundtrack|season pass|year pass|\bdlc\b|\bdemo\b|playtest|dedicated server|toolkit|redkit|creation kit|\bsdk\b|upgrade|art ?book/i;
function sameGame(a, b) {
  const [short, long] = norm(a).length <= norm(b).length ? [a, b] : [b, a];
  const n = norm(short);
  if (!n) return false;
  if (norm(long) === n) return true;
  const text = String(long).replace(/[™®©]/g, '');
  let i = 0;
  let seen = '';
  while (i < text.length && seen.length < n.length) seen += norm(text[i++]);
  const rest = text.slice(i);
  return seen === n && !EXTRA.test(rest) && (/^\s*[:(–—-]/.test(rest) || EDITION.test(rest.trim()));
}

// Names not on Steam (e.g. "ASBR") won't match; the user can pick the right page with "Search Steam".
async function findSteamId(name) {
  const items = await storeSearch(name.replace(/[^\p{L}\p{N}'.&]+/gu, ' ').trim() || name); // "Hollow Knight - Silksong" finds nothing with the dash
  const hit = items.find((i) => norm(i.name) === norm(name)) || items.find((i) => sameGame(name, i.name));
  return hit ? String(hit.id) : null;
}

// English and the US store: the games' names on this PC are English too, and nothing is missing for regional reasons
const storeSearch = async (term) => (await getJson(`${STORE}/api/storesearch/?term=${encodeURIComponent(term)}&l=english&cc=US`)).items || [];

// For manual matching by the user: raw Steam store search results
async function searchSteam(term) {
  return (await storeSearch(term)).filter((i) => i.type === 'app').slice(0, 10).map((i) => ({ id: String(i.id), name: i.name, image: i.tiny_image || '' }));
}

async function fetchSteamDetails(appId, lang = 'tr') {
  const r = await getJson(`${STORE}/api/appdetails?appids=${appId}&l=${lang === 'en' ? 'english' : 'turkish'}`);
  const d = r[appId]?.success ? r[appId].data : null;
  if (!d) return null;
  return {
    steamAppId: String(appId),
    lang,
    title: d.name,
    type: d.type,
    isSoftware: !['game', 'demo', 'mod', 'episode'].includes(d.type) || (d.genres || []).some((g) => +g.id >= 51 && +g.id <= 60), // 51-60: Steam's software genres
    description: d.short_description || '',
    genres: (d.genres || []).map((g) => g.description),
    developers: d.developers || [],
    publishers: d.publishers || [],
    releaseDate: d.release_date?.date || '',
    website: d.website || '',
    headerImage: d.header_image,
    background: d.background_raw,
  };
}

// The developer's official Steam announcements (patch notes etc.); no key needed
async function fetchSteamNews(appId) {
  const r = await getJson(`https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=${appId}&count=5&maxlength=260&feeds=steam_community_announcements&format=json`);
  const clean = (s) => String(s || '')
    .replace(/\{STEAM_CLAN_IMAGE\}\S*/g, '')
    .replace(/\[\/?[^\]]{1,40}\]/g, ' ') // BBCode tags
    .replace(/<[^>]*>/g, ' ')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (r.appnews?.newsitems || []).map((n) => ({
    title: clean(n.title), text: clean(n.contents), date: (n.date || 0) * 1000,
    url: `https://store.steampowered.com/news/app/${appId}/view/${n.gid}`,
  }));
}

// By content, not by name: a link to a web page instead of the picture on it must not be saved as an image
const isImage = (b) => (b[0] === 0xff && b[1] === 0xd8) || b.toString('latin1', 0, 4) === '\x89PNG' || b.toString('latin1', 0, 4) === 'GIF8'
  || (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') || /^ftyp(avif|avis)/.test(b.toString('latin1', 4, 12));

async function download(url, file, headers) {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
  if (!r.ok) return false;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000 || !isImage(buf)) return false; // Steam sometimes returns an empty/placeholder image
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, buf);
  return true;
}

// Newer games no longer have their library art at the fixed address (404); Steam's asset list has the current one. No key needed.
async function fetchSteamAssets(appId) {
  const input = { ids: [{ appid: +appId }], context: { language: 'english', country_code: 'US' }, data_request: { include_assets: true } };
  const r = await getJson(`https://api.steampowered.com/IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`);
  const a = r.response?.store_items?.[0]?.assets || {};
  const urls = (...names) => names.filter((n) => n && a.asset_url_format).map((n) => `${ASSETS}/${a.asset_url_format.replace('${FILENAME}', () => n)}`);
  return {
    hero: urls(a.library_hero),
    cover: urls(a.library_capsule_2x, a.library_capsule, a.hero_capsule_2x, a.hero_capsule), // hero_capsule: the store's portrait picture
  };
}

// Downloads a game's banner/cover/logo into the cache. Returns { hero, cover, logo } file paths
// have: images already downloaded (not re-downloaded when the language changes)
async function fetchSteamImages(appId, dir, meta, have = {}) {
  const out = {};
  let list;
  const assets = () => (list ||= fetchSteamAssets(appId).catch(() => ({ hero: [], cover: [] }))); // asked only if the fixed address fails
  const tryAll = async (kind, file, urls, more = () => []) => {
    if (have[kind]) return;
    for (const next of [() => urls, more]) {
      for (const u of (await next()).filter(Boolean)) {
        try { if (await download(u, path.join(dir, file))) { out[kind] = path.join(dir, file); return; } } catch { /* try the next one */ }
      }
    }
  };
  await Promise.all([
    tryAll('hero', 'hero.jpg', [`${CDN}/${appId}/library_hero.jpg`], async () => [...(await assets()).hero, meta?.background, meta?.headerImage]),
    tryAll('cover', 'cover.jpg', [`${CDN}/${appId}/library_600x900_2x.jpg`, `${CDN}/${appId}/library_600x900.jpg`], async () => (await assets()).cover),
    tryAll('logo', 'logo.png', [`${CDN}/${appId}/logo.png`]),
  ]);
  return out;
}

// BGRA bitmap -> two most dominant vivid colors + average. Used for the background glow.
function palette(buf, width, height) {
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  let ar = 0, ag = 0, ab = 0, n = 0;
  for (let i = 0; i < width * height * 4; i += 4) {
    const b = buf[i], g = buf[i + 1], r = buf[i + 2];
    ar += r; ag += g; ab += b; n++;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    const v = max / 255, s = max ? (max - min) / max : 0;
    if (v < 0.2 || s < 0.25) continue;
    let h = 0;
    if (max === r) h = ((g - b) / (max - min)) % 6;
    else if (max === g) h = (b - r) / (max - min) + 2;
    else h = (r - g) / (max - min) + 4;
    const bin = bins[Math.floor(((h * 60 + 360) % 360) / 30)];
    const w = s * v;
    bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
  }
  const hex = (r, g, b) => '#' + [r, g, b].map((x) => Math.round(Math.min(255, x)).toString(16).padStart(2, '0')).join('');
  const avg = n ? hex(ar / n, ag / n, ab / n) : '#333344';
  const ranked = bins.map((b, i) => ({ ...b, i })).filter((b) => b.w > 0).sort((a, b) => b.w - a.w);
  const color = (b) => hex(b.r / b.w, b.g / b.w, b.b / b.w);
  const primary = ranked[0] ? color(ranked[0]) : avg;
  // keep the second color a bit apart in hue so the gradient is visible
  const far = ranked.find((b) => Math.min(Math.abs(b.i - ranked[0].i), 12 - Math.abs(b.i - ranked[0].i)) >= 2);
  const secondary = far ? color(far) : ranked[1] ? color(ranked[1]) : avg;
  return { primary, secondary, average: avg };
}

// Optional, with the user's own Steam Web API key: playtimes from Steam's servers, which are newer than
// localconfig.vdf (Steam writes that file late). Needs "Game details" set to public in the Steam profile.
// Errors never include the URL, so the key can't end up in a log.
// names: also the games' names (a bigger answer)
async function fetchSteamPlaytimes(key, steamId, names = false) {
  const url = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key=${encodeURIComponent(key)}&steamid=${encodeURIComponent(steamId)}&include_played_free_games=1${names ? '&include_appinfo=1' : ''}&format=json`;
  let r;
  try { r = await fetch(url, { signal: AbortSignal.timeout(15000) }); } catch { throw new Error('E_STEAM_API'); }
  if (r.status === 401 || r.status === 403) throw new Error('E_STEAM_KEY');
  if (!r.ok) throw new Error('E_STEAM_API');
  const res = (await r.json().catch(() => ({}))).response || {};
  if (!res.games && !res.game_count) throw new Error('E_STEAM_PRIVATE'); // private profiles get an empty response
  return (res.games || []).map((g) => ({
    appId: String(g.appid), ...(names && { name: g.name }), playtime: g.playtime_forever || 0, playtime2wks: g.playtime_2weeks || 0, lastPlayed: (g.rtime_last_played || 0) * 1000,
  }));
}

// What Steam says about apps, no key needed: { appId: { name, game, cover, share } }. share: false if its maker doesn't let families share it.
// At most 100 at a time: the numbers are part of the address, and Steam refuses longer ones.
// {}: Steam has no name for it. Not in the answer at all: couldn't be found out this time.
const NOT_FOR_PLAYERS = /\b(pts|test|beta|experimental|staging|benchmark)\b|^spacewar$|^steam /i; // e.g. "PUBG: Test Server"
async function fetchSteamApps(ids) {
  const get = async (address) => {
    const r = await fetch(`https://api.steampowered.com/${address}`, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`${r.status} Steam`);
    return (await r.json()).response || {};
  };
  const input = { ids: ids.map((id) => ({ appid: +id })), context: { language: 'english', country_code: 'US' }, data_request: { include_assets: true } };
  const apps = {};
  const unsure = []; // no longer in the store, or only a page there: Steam's community knows what those are
  for (const x of (await get(`IStoreBrowseService/GetItems/v1/?input_json=${encodeURIComponent(JSON.stringify(input))}`)).store_items || []) {
    const { library_capsule: file, asset_url_format: at } = x.assets || {};
    if (!x.name || x.type === 14) unsure.push(x.id);
    apps[x.id] = { name: x.name || '', game: !x.type || x.type === 2 /* a mod */, cover: file && at ? `${ASSETS}/${at.replace('${FILENAME}', file)}` : `${CDN}/${x.id}/library_600x900.jpg`, share: x.categories?.feature_categoryids?.includes(62) };
  }
  if (!unsure.length) return apps;
  const list = await get(`ICommunityService/GetApps/v1/?${unsure.map((id, i) => `appids[${i}]=${id}`).join('&')}`).catch(() => null);
  for (const id of unsure) {
    const x = list?.apps?.find((a) => a.appid === id);
    if (!list) delete apps[id];
    else apps[id] = x?.name ? { ...apps[id], name: apps[id].name || x.name, game: x.app_type === 1 && !NOT_FOR_PLAYERS.test(x.name) } : {};
  }
  return apps;
}

// ---------- SteamGridDB: covers, banners and logos made by players (needs the user's own free key) ----------
const GRID = { cover: 'grids', hero: 'heroes', logo: 'logos' };
async function grid(key, address) {
  let r;
  try { r = await fetch(`https://www.steamgriddb.com/api/v2/${address}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15000) }); } catch { throw new Error('E_GRID'); }
  if (r.status === 401) throw new Error('E_GRID_KEY');
  if (r.status === 404) return []; // game not known there
  if (!r.ok) throw new Error('E_GRID');
  return (await r.json().catch(() => ({}))).data || [];
}
// Best rated first. Steam games are found by their number, others by name.
async function fetchGridImages(key, kind, name, steamAppId) {
  const filter = `?types=static${kind === 'cover' ? '&dimensions=600x900' : ''}`;
  let list = steamAppId ? await grid(key, `${GRID[kind]}/steam/${steamAppId}${filter}`) : [];
  if (!list.length) {
    const hits = await grid(key, `search/autocomplete/${encodeURIComponent(name)}`);
    const hit = hits.find((x) => sameGame(name, x.name)) || hits[0];
    if (hit) list = await grid(key, `${GRID[kind]}/game/${hit.id}${filter}`);
  }
  return list.filter((x) => x.url && x.thumb).slice(0, 40).map((x) => ({ url: x.url, thumb: x.thumb }));
}

// Wikipedia says "Action role-playing game" where Steam says "Action" and "RPG". Steam's words are used, so a genre has one name in the library;
// what Steam has no word for is only kept when there is nothing else.
const GENRES = [
  [/aksiyon|action|souls|nişancı|shooter|dövüş|fighting/i, 'Aksiyon', 'Action'],
  [/macera|adventure/i, 'Macera', 'Adventure'],
  [/rol yapma|role-playing|\brpg|souls/i, 'RYO', 'RPG'],
  [/strateji|strategy|taktik|tactic/i, 'Strateji', 'Strategy'],
  [/simülasyon|simülatör|simulation|simulator/i, 'Simülasyon', 'Simulation'],
  [/yarış|racing/i, 'Yarış', 'Racing'],
  [/\bspor|\bsport/i, 'Spor', 'Sports'],
  [/devasa çok oyunculu|massively multiplayer/i, 'Devasa Çok Oyunculu', 'Massively Multiplayer'],
];
function steamGenres(names, lang) {
  const known = GENRES.filter(([re]) => names.some((x) => re.test(x))).map(([, tr, en]) => (lang === 'en' ? en : tr));
  return known.length ? known : names.map((x) => x.replace(/ (video )?(oyunu|oyun|game)$/i, ''));
}

module.exports = { steamGenres, fetchSteamPlaytimes, fetchSteamApps, fetchGridImages, WIKI_HEADERS, fetchSteamNews, sameGame, isImage, findSteamId, searchSteam, fetchWikiDetails, fetchSteamDetails, fetchSteamImages, download, palette };
