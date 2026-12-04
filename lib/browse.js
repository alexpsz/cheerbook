'use strict';
// The home page's video cards: which cheer counts as having a video, which of its
// videos one click plays, where a YouTube cover image is, and
// the one-click "play this video" intent the editor accepts. Pure: no DOM, no storage, no network.
//
const VD = require('./video');

/** Where cover images come from: YouTube's thumbnail host, and nothing else. */
const COVER_ORIGINS = Object.freeze(['https://i.ytimg.com']);
/** sessionStorage: one click's intent, read once by the editor. */
const PLAY_KEY = 'cheerbook.play.v1';
/** How long after the click the editor still accepts it (ms); long enough for a slow page, too short to linger. */
const PLAY_TTL = 30000;
/**
 * sessionStorage: what the clicked cover looked like, so the editor can draw the same cover where the video will
 * be before its first frame (site/editor/cover-sync.js reads it once, under the same rules as coverNote).
 */
const COVER_KEY = 'cheerbook.cover.v1';
/** A cover image the editor may draw: one of coverImage()'s, on COVER_ORIGINS, for the video it names. */
const COVER_SRC = /^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/(?:mq|hq|sd|maxres)default\.jpg$/;

const SITE_NAMES = Object.freeze({ youtube: 'YouTube', bilibili: 'Bilibili', niconico: 'niconico' });
const KIND_NAMES = Object.freeze({ mv: 'MV', audio: '音频', performance: '表演版', live: '现场', other: '其他视频' });
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

/** A file's videos this site can play, each copied down to the fields the format defines. */
function cardVideos(videos) {
  if (!Array.isArray(videos)) return [];
  const out = [];
  for (const entry of videos) {
    const link = VD.linkFromFile(entry);
    if (!link) continue;
    // YouTube and niconico are named by their id alone; Bilibili also by its part.
    const video = link.platform === 'bilibili' ? { platform: 'bilibili', id: link.bvid, ...(link.page > 1 ? { page: link.page } : {}) } : { platform: link.platform, id: link.id };
    video.start = VD.fileStart(entry);
    if (VD.FILE_KINDS.includes(entry.kind)) video.kind = entry.kind;
    out.push(video);
  }
  return out.slice(0, VD.MAX_FILE_VIDEOS);
}

/**
 * "YouTube · MV", "Bilibili P2 · 现场": a video in a few words, platform first. `kinds`: the names of the
 * kinds in the page's language (the site's words, site.video.kind.*); Chinese when not given.
 */
function videoLabel(video, kinds = KIND_NAMES) {
  if (!video || !SITE_NAMES[video.platform]) return '';
  const site = SITE_NAMES[video.platform] + (video.platform === 'bilibili' && video.page > 1 ? ` P${video.page}` : '');
  const kind = Object.hasOwn(KIND_NAMES, video.kind) && kinds && typeof kinds[video.kind] === 'string' ? kinds[video.kind] : '';
  return kind ? `${site} · ${kind}` : site;
}

/** Labels for all of a file's videos; two that would read the same are numbered ("Bilibili 1", "Bilibili 2"). */
function videoLabels(videos, kinds = KIND_NAMES) {
  const list = Array.isArray(videos) ? videos : [];
  const plain = list.map(video => videoLabel(video, kinds));
  const seen = new Map();
  return plain.map(label => {
    if (plain.filter(other => other === label).length < 2) return label;
    const n = (seen.get(label) || 0) + 1;
    seen.set(label, n);
    return `${label} ${n}`;
  });
}

/**
 * What a click on a card plays, also used by the editor to choose the attached video:
 * - `{ own: true, link }` when this browser keeps the listener's own choice for this cheer (another video,
 *   or one of the file's at another start; lib/video.js `isCustomRecord`). Playing it keeps that choice,
 *   where playing one of the file's videos would replace it.
 * - `{ index }` otherwise: the file's video used here last time (`lastFileVideo`), else the file's first.
 * - null when the file has no video.
 */
function cardChoice(videos, record) {
  const list = Array.isArray(videos) ? videos : [];
  if (!list.length) return null;
  try {
    if (record && VD.isCustomRecord(record, list) && VD.videoWatchURL(record.link)) return { own: true, link: record.link };
    const last = VD.lastFileVideo(record, list);
    return { index: last >= 0 ? last : 0 };
  } catch {
    return { index: 0 };
  }
}

/** The site of a link the listener chose ("YouTube"), for a card that plays it. */
const linkLabel = link => (link && SITE_NAMES[link.platform]) || '';

/**
 * The key the editor keeps a cheer's video under (site/editor/app.js `chartKey`): the file's repository path
 * or the song identity when there is no repository path.
 */
function recordKey(path, song) {
  if (typeof path === 'string' && path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[\\]/.test(part))) return path;
  const title = song && typeof song.title === 'string' ? song.title : '', artist = song && typeof song.artist === 'string' ? song.artist : '';
  return title && artist ? [artist, title].join('\n') : null;
}

function readableVideo(record) {
  return record && typeof record === 'object' && !Array.isArray(record) && record.link && typeof record.link === 'object';
}

/** Keep usable choices from older history objects when updating one song. */
function cleanVideoHistory(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter(([, record]) => readableVideo(record))
    .map(([key, record]) => [key, { ...record, at: Number.isFinite(record.at) ? record.at : 0 }]));
}

/** The record this browser keeps for a library cheer (cheerbook.editor.videos.v1, keyed by its path), or null. */
function savedRecord(store, path, song) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) return null;
  const songKey = typeof song === 'string' ? song : recordKey(null, song);
  // A plain library path is its own key. Paths with # or ? were once kept under the song key, so only those
  // (and files with no path) may fall back to it.
  for (const key of typeof path === 'string' && !/[?#]/.test(path) ? [path] : [path, songKey]) {
    if (!key || !Object.hasOwn(store, key)) continue;
    const record = store[key];
    if (readableVideo(record)) return record;
  }
  return null;
}

/** A YouTube video's cover: `{ src, srcset }` on COVER_ORIGINS; null for anything else (Bilibili offers no cover a page may load). */
function coverImage(video) {
  if (!video || video.platform !== 'youtube' || typeof video.id !== 'string' || !YOUTUBE_ID.test(video.id)) return null;
  const base = `${COVER_ORIGINS[0]}/vi/${video.id}/`;
  const candidates = [['mqdefault', 320], ['hqdefault', 480], ['sddefault', 640], ['maxresdefault', 1280]]
    .map(([name, width]) => ({ src: base + name + '.jpg', width }));
  return { src: candidates[0].src, srcset: candidates.map(item => `${item.src} ${item.width}w`).join(', '), candidates };
}

/**
 * The intent one click on a card records: which file (the `?cheer=` value), and either one of its videos or
 * the listener's own choice (`target` = 'own'), and when. `explicit`: the visitor picked this one of the file's
 * videos by name ("其他视频"), rather than clicking the cover, which plays whatever the card offers.
 */
function playIntent(path, target, now, explicit = false) {
  if (typeof path !== 'string' || !path || !Number.isFinite(now)) return null;
  if (target === 'own') return { path, own: true, at: now };
  const link = VD.linkFromFile(target);
  if (!link) return null;
  return { path, platform: target.platform, id: target.id, ...(link.platform === 'bilibili' && link.page > 1 ? { page: link.page } : {}), ...(explicit === true ? { explicit: true } : {}), at: now };
}

/**
 * What the editor needs to draw the clicked cover again (so the cover carries on from the card into the editor), from `intent` (playIntent's)
 * and `look`, read off the card: `palette` ('rose' or 'blue'), `initial` (the sleeve's first grapheme), `scale` (that
 * glyph's font size over the cover's width, so the copy keeps its proportions at any size) and `src`, the cover
 * image the card shows, only after it has loaded. YouTube videos only (Bilibili offers no cover a
 * page may load, and no ready signal to hand over on); null for anything else. Never a new image: `src` must be the
 * one the card already shows.
 */
function coverNote(intent, look) {
  if (!intent || typeof intent !== 'object' || typeof intent.path !== 'string' || !intent.path || !Number.isFinite(intent.at)) return null;
  const id = intent.own === true ? look && look.id : intent.platform === 'youtube' ? intent.id : null;
  if (typeof id !== 'string' || !YOUTUBE_ID.test(id) || !look || typeof look !== 'object') return null;
  const note = { path: intent.path, id, at: intent.at, palette: look.palette === 'blue' ? 'blue' : 'rose' };
  if (typeof look.initial === 'string' && look.initial && look.initial.length <= 16) note.initial = look.initial;
  if (Number.isFinite(look.scale) && look.scale > 0 && look.scale < 1) note.scale = Math.round(look.scale * 10000) / 10000;
  const src = typeof look.src === 'string' ? COVER_SRC.exec(look.src) : null;
  if (src && src[1] === id) note.src = look.src;
  return note;
}

/** Long enough for any path the library accepts, percent-encoded, with the rest of an intent. */
const MAX_INTENT = 8000;

/**
 * What to load now in the opened file, from `raw` (what session storage held, as a string), when it is an
 * intent for exactly this `path` (the `?cheer=` value as given) made within PLAY_TTL before `now` (taken
 * when the video would load): `{ index }` of one of the file's videos, `{ own: true }` for the listener's
 * own choice (which the editor still has to hold), or null. The caller removes the intent before asking,
 * so it is used at most once.
 */
function acceptIntent(raw, path, fileVideos, now) {
  if (typeof raw !== 'string' || raw.length > MAX_INTENT || typeof path !== 'string' || !path || !Array.isArray(fileVideos) || !Number.isFinite(now)) return null;
  let intent;
  try { intent = JSON.parse(raw); } catch { return null; }
  if (!intent || typeof intent !== 'object' || Array.isArray(intent) || intent.path !== path) return null;
  if (typeof intent.at !== 'number' || !Number.isFinite(intent.at)) return null;
  const age = now - intent.at;
  if (age < 0 || age > PLAY_TTL) return null;
  if (intent.own === true) return { own: true };
  const link = VD.linkFromFile({ platform: intent.platform, id: intent.id, page: intent.page });
  if (!link) return null;
  const index = fileVideos.findIndex(entry => VD.sameVideo(VD.linkFromFile(entry), link));
  return index >= 0 ? { index, explicit: intent.explicit === true } : null;
}

/** The home page in each language: `/` for Chinese, `/ja/`, `/en/`, `/ko/`, each also as `index.html`. */
const HOME_PATH = /^\/(?:(?:ja|en|ko)\/)?(?:index\.html)?$/;

/**
 * Whether the page was reached by a link on this site's home page (`referrer` as the browser gives it, `origin`
 * this site's): an intent is only taken on that navigation, not on one typed, bookmarked or linked from elsewhere.
 */
function fromHome(referrer, origin) {
  try {
    const url = new URL(referrer);
    return url.origin === origin && HOME_PATH.test(url.pathname);
  } catch {
    return false;
  }
}

// The query carries an encoded URL pathname. Decode that pathname once, after the
// query parser has unwrapped it, so a literal percent in a folder name survives.
function editorLocation(search) {
  const wanted = new URLSearchParams(search).get('cheer');
  try { return { wanted, path: wanted?.startsWith('/') ? decodeURIComponent(wanted.slice(1)) : null }; }
  catch { return { wanted, path: null }; }
}

/**
 * A page transition that is skipped, or that the browser gives up (a first frame held too long, a
 * page not ready to take part, a hidden tab), rejects its `ready` promise. Nothing waits on it, so
 * that interruption is taken here and nowhere else; any other failure is still reported.
 * Self-contained: the site build writes this function into /editor/cover-sync.js as it is.
 */
function quietTransition(transition) {
  transition?.ready?.catch(error => {
    if (!(error instanceof DOMException) || !/^(?:AbortError|InvalidStateError|TimeoutError)$/.test(error.name)) throw error;
  });
}

/** Ends a transition now, its interruption taken as above. With `quietTransition` it is written into /editor/cover-sync.js too. */
function skipTransition(transition) {
  quietTransition(transition);
  transition?.skipTransition();
}

function editorSearch(path, search = '') {
  const rest = new URLSearchParams(search);
  rest.delete('cheer');
  const params = rest.toString();
  const pathname = path && '/' + path.split('/').map(encodeURIComponent).join('/');
  const query = [params, pathname && 'cheer=' + encodeURIComponent(pathname)].filter(Boolean).join('&');
  return query ? '?' + query : '';
}

function originalSearch(path, from) {
  return editorSearch(path) + '&original' + (from ? '&from=' + encodeURIComponent(from) : '');
}

module.exports = {
  cleanVideoHistory, originalSearch, editorSearch, editorLocation, quietTransition, skipTransition, COVER_ORIGINS, PLAY_KEY, PLAY_TTL, COVER_KEY, COVER_SRC, HOME_PATH, SITE_NAMES, KIND_NAMES,
  MAX_INTENT, cardVideos, videoLabel, videoLabels, cardChoice, linkLabel, recordKey, savedRecord, fromHome, coverImage, playIntent, acceptIntent, coverNote,
};
