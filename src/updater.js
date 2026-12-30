// In-app updates: finds the newest installer on the repository's release page and downloads it.
const fs = require('fs');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const REPO = 'yigittozdemirr/game-center'; // GitHub redirects this if the repository is renamed to "ludora"

// "1.10.0" > "1.9.2"
function isNewer(a, b) {
  const pa = String(a).split('.').map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}

// GitHub's release -> { version, notes, url, size, sha256 }, or null if there's nothing newer to install.
// Only installers published on this repository's release page (under its old or new name) count.
function pickUpdate(release, current) {
  const version = String(release?.tag_name || '').replace(/^v/, '');
  const asset = (release?.assets || []).find((a) => /^Ludora-Setup-[\d.]+\.exe$/.test(a.name));
  if (!asset || !/^https:\/\/github\.com\/yigittozdemirr\/(game-center|ludora)\/releases\/download\//.test(asset.browser_download_url)) return null;
  if (!isNewer(version, current)) return null;
  return { version, notes: String(release.body || '').slice(0, 4000), url: asset.browser_download_url, size: asset.size, sha256: (String(asset.digest || '').match(/^sha256:([0-9a-f]{64})$/i) || [])[1]?.toLowerCase() || null };
}

async function findUpdate(current) {
  const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Ludora' }, signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw new Error(`GitHub ${r.status}`);
  return pickUpdate(await r.json(), current);
}

// Downloads to file and checks it against GitHub's size and SHA-256. progress(0..1)
async function downloadUpdate(update, file, progress = () => {}) {
  const r = await fetch(update.url, { signal: AbortSignal.timeout(15 * 60000) });
  if (!r.ok || !r.body) throw new Error('E_DOWNLOAD');
  const total = update.size || +r.headers.get('content-length') || 0;
  const hash = crypto.createHash('sha256');
  let got = 0;
  await pipeline(Readable.fromWeb(r.body), new Transform({
    transform(chunk, _enc, next) { got += chunk.length; hash.update(chunk); if (total) progress(Math.min(1, got / total)); next(null, chunk); },
  }), fs.createWriteStream(file));
  if ((update.size && got !== update.size) || (update.sha256 && hash.digest('hex') !== update.sha256)) {
    fs.rmSync(file, { force: true });
    throw new Error('E_DOWNLOAD');
  }
  return file;
}

module.exports = { isNewer, pickUpdate, findUpdate, downloadUpdate };
