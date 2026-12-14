'use strict'; // Select a homepage video and hand one explicit play request to the editor.
const VD = require('./video-links');
/** Where cover images come from: YouTube's thumbnail host, and nothing else. */ const COVER_ORIGINS = Object.freeze([
  'https://i.ytimg.com',
]);
/** sessionStorage: one click's intent, read once by the editor. */ const PLAY_KEY = 'cheerbook.play.v1',
  HISTORY_KEY = 'cheerbook.editor.videos.v1';
/** How long after the click the editor still accepts it (ms); long enough for a slow page, too short to linger. */ const PLAY_TTL = 30000;
/** Session storage carries the clicked cover until the first video frame replaces it. */ const COVER_KEY =
  'cheerbook.cover.v1';
/** A cover image the editor may draw: one of coverImage()'s, on COVER_ORIGINS, for the video it names. */
const SRC = /^https:\/\/i\.ytimg\.com\/vi\/([A-Za-z0-9_-]{11})\/(?:mq|hq|sd|maxres)default\.jpg$/;
const SITE_NAMES = Object.freeze({ youtube: 'YouTube', bilibili: 'Bilibili', niconico: 'niconico' }),
  { YOUTUBE_ID } = VD;
const KIND_NAMES = Object.freeze({ mv: 'MV', audio: '音频', performance: '表演版', live: '现场', other: '其他视频' });
/** Both sets of keys come from the file format. The catalog check collects them through this same function. */
function videoKindNames(t, section = 'site') {
  const prefix = section === 'editor' ? 'editor.video.kind.' : 'site.video.kind.';
  return Object.fromEntries(VD.FILE_KINDS.map(kind => [kind, t ? t(prefix + kind) : KIND_NAMES[kind]]));
}
/** A file's videos this site can play, each copied down to the fields the format defines. */ function cardVideos(
  videos
) {
  if (!Array.isArray(videos)) return [];
  const out = [];
  for (const entry of videos) {
    const video = VD.cardEntry(entry);
    if (video) out.push(video);
    if (out.length === VD.MAX_FILE_VIDEOS) break;
  }
  return out;
}
/** Prefix the localized kind with the platform and any Bilibili part number. */ function videoLabel(
  video,
  kinds = KIND_NAMES
) {
  if (!video || !SITE_NAMES[video.platform]) return '';
  const site = SITE_NAMES[video.platform] + (video.platform === 'bilibili' && video.page > 1 ? ` P${video.page}` : '');
  const kind =
    Object.hasOwn(KIND_NAMES, video.kind) && kinds && typeof kinds[video.kind] === 'string' ? kinds[video.kind] : '';
  return kind ? `${site} · ${kind}` : site;
}
/** Labels for all of a file's videos; two that would read the same are numbered ("Bilibili 1", "Bilibili 2"). */
function videoLabels(videos, kinds = KIND_NAMES) {
  const plain = (Array.isArray(videos) ? videos : []).map(video => videoLabel(video, kinds)),
    counts = new Map(),
    seen = new Map();
  plain.forEach(label => counts.set(label, (counts.get(label) || 0) + 1));
  return plain.map(label => {
    if (counts.get(label) === 1) return label;
    const n = (seen.get(label) || 0) + 1;
    seen.set(label, n);
    return `${label} ${n}`;
  });
}
/** The card and editor open the listener's own video, the last file video, or the first available. */ function cardChoice(
  videos,
  record
) {
  if (!Array.isArray(videos) || !videos.length) return null;
  try {
    const { own, index } = VD.recordChoice(record, videos);
    return own && VD.videoWatchURL(record.link) ? { own: true, link: record.link } : { index: Math.max(0, index) };
  } catch {
    return { index: 0 };
  }
}
/** The site of a link the listener chose ("YouTube"), for a card that plays it. */ const linkLabel = link =>
  (link && SITE_NAMES[link.platform]) || '';
/** Prefer the community path, falling back to the artist and title of a local song. */ function recordKey(path, song) {
  if (
    typeof path === 'string' &&
    path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[\\]/.test(part))
  )
    return path;
  const title = song && typeof song.title === 'string' ? song.title : '',
    artist = song && typeof song.artist === 'string' ? song.artist : '';
  return title && artist ? [artist, title].join('\n') : null;
}
const readableVideo = record =>
  record && typeof record === 'object' && !Array.isArray(record) && record.link && typeof record.link === 'object';
/** Keep usable choices from older history objects when updating one song. */ function cleanVideoHistory(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  return Object.fromEntries(
    Object.entries(saved)
      .filter(([, record]) => readableVideo(record))
      .map(([key, record]) => [key, { ...record, at: Number.isFinite(record.at) ? record.at : 0 }])
  );
}
/** The record this browser keeps for a library cheer (cheerbook.editor.videos.v1, keyed by its path), or null. */
function savedRecord(store, path, song) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) return null;
  const songKey = typeof song === 'string' ? song : recordKey(null, song);
  for (const key of typeof path === 'string' && !/[?#]/.test(path) ? [path] : [path, songKey]) {
    // Use old key only for missing paths or # or ?.
    if (!key || !Object.hasOwn(store, key)) continue;
    const record = store[key];
    if (readableVideo(record)) return record;
  }
  return null;
}
/** A YouTube video's cover: `{ src, srcset }` on COVER_ORIGINS; null for anything else (Bilibili offers no cover a page may load). */
function coverImage(video) {
  if (!video || video.platform !== 'youtube' || typeof video.id !== 'string' || !YOUTUBE_ID.test(video.id)) return null;
  const base = `${COVER_ORIGINS[0]}/vi/${video.id}/`,
    candidates = [
      ['mqdefault', 320],
      ['hqdefault', 480],
      ['sddefault', 640],
      ['maxresdefault', 1280],
    ].map(([name, width]) => ({ src: base + name + '.jpg', width }));
  return {
    src: candidates[0].src,
    srcset: candidates.map(item => `${item.src} ${item.width}w`).join(', '),
    candidates,
  };
}
/** Record the file and video chosen on the card. An own choice must still exist when opened. */
function playIntent(path, target, now, explicit = false) {
  if (typeof path !== 'string' || !path || !Number.isFinite(now)) return null;
  if (target === 'own') return { path, own: true, at: now };
  const link = VD.linkFromFile(target);
  if (!link) return null;
  return {
    path,
    platform: target.platform,
    id: target.id,
    ...(link.platform === 'bilibili' && link.page > 1 ? { page: link.page } : {}),
    ...(explicit === true ? { explicit: true } : {}),
    at: now,
  };
}
/** Recreate only a YouTube cover the card has already loaded. Scale the initial with the cover width. */ function coverNote(
  intent,
  look
) {
  if (
    !intent ||
    typeof intent !== 'object' ||
    typeof intent.path !== 'string' ||
    !intent.path ||
    !Number.isFinite(intent.at)
  )
    return null;
  const id = intent.own === true ? look && look.id : intent.platform === 'youtube' ? intent.id : null;
  if (typeof id !== 'string' || !YOUTUBE_ID.test(id) || !look || typeof look !== 'object') return null;
  const view = coverLook(id, look);
  if (view.scale) view.scale = Math.round(view.scale * 10000) / 10000;
  return { path: intent.path, id, at: intent.at, ...view };
}
/** Filter both the card's appearance and the saved copy consumed before the first frame. */ function coverLook(
  id,
  look
) {
  const view = { palette: look.palette === 'blue' ? 'blue' : 'rose' };
  if (typeof look.initial === 'string' && look.initial && look.initial.length <= 16) view.initial = look.initial;
  if (Number.isFinite(look.scale) && look.scale > 0 && look.scale < 1) view.scale = look.scale;
  const src = typeof look.src === 'string' ? SRC.exec(look.src) : null;
  if (src && src[1] === id) view.src = look.src;
  return view;
}
/** Long enough for any path the library accepts, percent-encoded, with the rest of an intent. */ const MAX_INTENT = 8000;
/** Consume once. Match the exact cheer path, then check expiry at load time and resolve the video again. */
function acceptIntent(raw, path, fileVideos, now) {
  if (
    typeof raw !== 'string' ||
    raw.length > MAX_INTENT ||
    typeof path !== 'string' ||
    !path ||
    !Array.isArray(fileVideos) ||
    !Number.isFinite(now)
  )
    return null;
  let intent;
  try {
    intent = JSON.parse(raw);
  } catch {
    return null;
  }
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
const HOME = /^\/(?:(?:ja|en|ko)\/)?(?:index\.html)?$/;
/** Only a same-site navigation from home may consume the play request. */ function fromHome(referrer, origin) {
  try {
    const url = new URL(referrer);
    return url.origin === origin && HOME.test(url.pathname);
  } catch {
    return false;
  }
}
/** The query parser already decoded one layer. Decode the URL pathname exactly once more. */ function editorLocation(
  search
) {
  const wanted = new URLSearchParams(search).get('cheer');
  try {
    return { wanted, path: wanted?.startsWith('/') ? decodeURIComponent(wanted.slice(1)) : null };
  } catch {
    return { wanted, path: null };
  }
}
/** Ignore expected interruptions when a page transition is skipped, hidden or times out. */ function quietTransition(
  transition
) {
  transition?.ready?.catch(error => {
    if (!(error instanceof DOMException) || !/^(?:AbortError|InvalidStateError|TimeoutError)$/.test(error.name))
      throw error;
  });
}
/** Ends a transition now, its interruption taken as above. With `quietTransition` it is written into /editor/cover-sync.js too. */
function skipTransition(transition) {
  quietTransition(transition);
  transition?.skipTransition();
}
const encodeSegments = segments => segments.map(encodeURIComponent).join('/'),
  encodePath = path => encodeSegments(path.split('/'));
/** A site path with every segment percent-encoded, for href attributes. */ const href = file => '/' + encodePath(file);
function editorSearch(path, search = '') {
  const rest = new URLSearchParams(search);
  rest.delete('cheer');
  const params = rest.toString(),
    pathname = path && href(path);
  const query = [params, pathname && 'cheer=' + encodeURIComponent(pathname)].filter(Boolean).join('&');
  return query ? '?' + query : '';
}
const originalSearch = (path, from) =>
  editorSearch(path) + '&original' + (from ? '&from=' + encodeURIComponent(from) : '');
module.exports = {
  encodeSegments,
  encodePath,
  href,
  cleanVideoHistory,
  originalSearch,
  editorSearch,
  editorLocation,
  quietTransition,
  skipTransition,
  COVER_ORIGINS,
  HISTORY_KEY,
  PLAY_KEY,
  PLAY_TTL,
  COVER_KEY,
  COVER_SRC: SRC,
  HOME_PATH: HOME,
  SITE_NAMES,
  KIND_NAMES,
  MAX_INTENT,
  cardVideos,
  videoLabel,
  videoLabels,
  videoKindNames,
  cardChoice,
  linkLabel,
  recordKey,
  savedRecord,
  fromHome,
  coverImage,
  playIntent,
  acceptIntent,
  coverNote,
  coverLook,
};
