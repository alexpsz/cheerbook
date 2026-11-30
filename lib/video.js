'use strict';
// Shared by the browser editor and its tests. Only validated fields reach the output URLs.
const YOUTUBE_FRAME_ORIGINS = Object.freeze(['https://www.youtube.com', 'https://www.youtube-nocookie.com']);
const BILIBILI_FRAME_ORIGINS = Object.freeze(['https://player.bilibili.com', 'https://www.bilibili.com']);
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com', 'youtu.be']);
const BILIBILI_HOSTS = new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com']);
const SHORT_HOSTS = new Set(['b23.tv', 'bili2233.cn', 'youtube.app.goo.gl', 'goo.gl', 't.co', 'bit.ly', 'tinyurl.com']);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const BVID = /^BV[0-9A-Za-z]{10}$/;
const AID = /^[1-9][0-9]{0,14}$/;

const validStart = value => Number.isInteger(value) && value >= 0 && value <= 86400;
const validPage = value => Number.isInteger(value) && value >= 1 && value <= 1000;
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const unsupported = () => ({ ok: false, reason: 'unsupported' });

function parseStart(text, allowFraction) {
  if (!text) return null;
  let seconds;
  if (/^\d+$/.test(text)) {
    seconds = Number(text);
  } else if (allowFraction && /^\d+\.\d+$/.test(text)) {
    seconds = Number(text.slice(0, text.indexOf('.')));
  } else {
    const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
    if (!units) return null;
    seconds = Number(units[1] || 0) * 3600 + Number(units[2] || 0) * 60 + Number(units[3] || 0);
  }
  return validStart(seconds) ? seconds : null;
}

function parseVideoLink(text) {
  if (typeof text !== 'string') return unsupported();
  const input = text.trim();
  // Read the literal path before URL can remove dot segments or reinterpret a backslash.
  const parts = /^(?:https?:\/\/)?[a-z0-9.-]+(?::\d+)?(\/[^?#]*)?(?=[?#]|$)/i.exec(input);
  if (!parts || /[\t\r\n]/.test(input)) return unsupported();
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
  } catch {
    return unsupported();
  }
  if (url.port) return unsupported(); // URL omits the default port for its scheme.
  const host = url.hostname;
  if (SHORT_HOSTS.has(host.replace(/^www\./, ''))) return { ok: false, reason: 'shortLink' };
  const path = parts[1] || '';
  const params = url.searchParams;
  if (YOUTUBE_HOSTS.has(host)) {
    let id;
    if (host === 'youtu.be') id = path.slice(1);
    else if (path === '/watch') id = params.get('v');
    else id = /^\/(?:shorts|live|embed|v)\/([^/]+)$/.exec(path)?.[1];
    if (!matches(id, YOUTUBE_ID)) return unsupported();
    return { ok: true, platform: 'youtube', id, start: parseStart(params.get('t') ?? params.get('start'), false) };
  }
  if (!BILIBILI_HOSTS.has(host)) return unsupported();
  const code = /^\/video\/([^/]+)\/?$/.exec(path)?.[1];
  if (!code) return unsupported();
  const bvid = BVID.test(code) ? code : null;
  const aid = /^av(\d{1,15})$/i.exec(code)?.[1].replace(/^0+/, '') || null;
  if (!bvid && !aid) return unsupported();
  const p = params.get('p');
  const page = matches(p, /^\d+$/) ? Number(p) : 1;
  return { ok: true, platform: 'bilibili', bvid, aid, page: validPage(page) ? page : 1, start: parseStart(params.get('t'), true) };
}

// Snapshot each caller-controlled field once, so the builders use exactly the values checked.
function checkedLink(link) {
  try {
    if (!link || typeof link !== 'object' || Array.isArray(link) || link.ok !== true) return null;
    const { platform, start } = link;
    if (start !== null && !validStart(start)) return null;
    if (platform === 'youtube') {
      const { id } = link;
      return matches(id, YOUTUBE_ID) ? { platform, id, start } : null;
    }
    if (platform !== 'bilibili') return null;
    const { bvid, aid, page } = link;
    if (!validPage(page)) return null;
    const hasBvid = aid === null && matches(bvid, BVID);
    const hasAid = bvid === null && matches(aid, AID);
    if (!hasBvid && !hasAid) return null;
    return { platform, bvid, aid, page, start };
  } catch {
    return null;
  }
}

function videoWatchURL(link) {
  const video = checkedLink(link);
  if (!video) return null;
  if (video.platform === 'youtube') {
    const params = new URLSearchParams({ v: video.id });
    if (video.start !== null) params.set('t', video.start + 's');
    return 'https://www.youtube.com/watch?' + params;
  }
  const url = new URL('https://www.bilibili.com/video/' + (video.bvid ?? 'av' + video.aid) + '/');
  if (video.page > 1) url.searchParams.set('p', video.page);
  if (video.start !== null) url.searchParams.set('t', video.start);
  return url.href;
}

function bilibiliEmbedURL(link, options = {}) {
  const video = checkedLink(link);
  if (video?.platform !== 'bilibili') return null;
  let start = video.start;
  try {
    const override = options?.start;
    if (validStart(override)) start = override;
  } catch {
    // An unreadable override also falls back to the link's start.
  }
  const params = new URLSearchParams(video.bvid ? { bvid: video.bvid } : { aid: video.aid });
  params.set('p', video.page);
  params.set('autoplay', '0');
  params.set('danmaku', '0');
  if (start > 0) params.set('t', start);
  return 'https://player.bilibili.com/player.html?' + params;
}

// The videos a cheer file carries (spec/README.md §3.6), and what this browser remembers.
// A file's entry has only the platform, the id (a BV id for Bilibili), the part, where the song's
// 0 s is in the video (`start`, may be negative) and a kind; it never holds an address or a title.
const FILE_KINDS = Object.freeze(['mv', 'audio', 'performance', 'live', 'other']);
const FILE_START = Object.freeze({ min: -7200, max: 86400 });
const MAX_FILE_VIDEOS = 4;
const validFileStart = value => typeof value === 'number' && Number.isFinite(value) && value >= FILE_START.min && value <= FILE_START.max;

/** A file's entry as a link the builders above take (its start left out), or null when it is not one this page can play. */
function linkFromFile(entry) {
  try {
    if (!entry || typeof entry !== 'object') return null;
    const { platform, id } = entry;
    if (platform === 'youtube') return matches(id, YOUTUBE_ID) ? { ok: true, platform, id, start: null } : null;
    if (platform !== 'bilibili' || !matches(id, BVID)) return null;
    const page = entry.page ?? 1;
    return validPage(page) ? { ok: true, platform, bvid: id, aid: null, page, start: null } : null;
  } catch {
    return null;
  }
}

/** Where the song's 0 s is in a file's entry (0 when it does not say). */
const fileStart = entry => (entry && validFileStart(entry.start) ? entry.start : 0);

/**
 * The entry for a loaded link whose song starts `start` seconds into it (rounded to the millisecond),
 * keeping `kind` when it is one of the format's; null for a link the format cannot hold (a Bilibili
 * av number) or a start out of range.
 */
function fileEntry(link, start, kind = null) {
  const video = checkedLink(link);
  if (!video || !validFileStart(start)) return null;
  let entry;
  if (video.platform === 'youtube') entry = { platform: 'youtube', id: video.id };
  else if (video.bvid) entry = { platform: 'bilibili', id: video.bvid, ...(video.page > 1 ? { page: video.page } : {}) };
  else return null;
  entry.start = Math.round(start * 1000) / 1000 || 0;
  if (FILE_KINDS.includes(kind)) entry.kind = kind;
  return entry;
}

/** Which video a file entry or a link names; two with the same identity are the same video. */
function identity(value) {
  if (!value || typeof value !== 'object') return null;
  if (value.platform === 'youtube') return typeof value.id === 'string' ? 'youtube:' + value.id : null;
  if (value.platform !== 'bilibili') return null;
  const id = typeof value.bvid === 'string' ? value.bvid : value.ok === true ? null : value.id;
  if (typeof id === 'string') return `bilibili:${id}:${value.page ?? 1}`;
  return typeof value.aid === 'string' ? `bilibili-av:${value.aid}:${value.page ?? 1}` : null;
}
const sameVideo = (a, b) => identity(a) !== null && identity(a) === identity(b);
const sameStart = (a, b) => Math.abs(a - b) < 0.0005;

/**
 * The file's videos with `entry` in: it replaces the entry for the same video (keeping that one's
 * kind when `entry` has none, and its place), or is added at the end. Null when the file already
 * has the most it may hold. Returns `{ videos, replaced }`; the list given is not changed.
 */
function withFileVideo(videos, entry) {
  const list = Array.isArray(videos) ? videos.slice() : [];
  const at = list.findIndex(video => sameVideo(video, entry));
  if (at >= 0) {
    const kind = entry.kind ?? list[at].kind;
    list[at] = { ...entry, ...(kind ? { kind } : {}) };
    return { videos: list, replaced: true };
  }
  if (list.length >= MAX_FILE_VIDEOS) return null;
  list.push(entry);
  return { videos: list, replaced: false };
}

/**
 * Where the song's 0 s is in a loaded video (null while there is none to say). YouTube: the start the
 * editor's time runs on now (`videoOffset`), marked or nudged alike, so what is heard, remembered and
 * written are one value. Bilibili: the start it was loaded with ("提前 / 推后" there corrects when
 * the listener pressed "开始"; the page cannot read the player's position).
 */
function loadedSongStart(video, videoOffset) {
  if (!video || !video.link) return null;
  if (video.mode === 'youtube') return video.loading ? null : validFileStart(videoOffset) ? videoOffset : 0;
  if (video.mode !== 'bilibili') return null;
  const start = video.songStart ?? video.start ?? 0;
  return validFileStart(start) ? start : 0;
}

/**
 * The song start a remembered record holds: YouTube's offset (marked or not); for Bilibili the song start
 * it was loaded with (`songStart`, which may be negative), or else the point it was opened at.
 */
function recordStart(record) {
  if (!record || !record.link) return 0;
  if (record.link.platform === 'youtube') return validFileStart(record.offset) ? record.offset : 0;
  if (validFileStart(record.songStart)) return record.songStart;
  return validFileStart(record.start) ? record.start : 0;
}

/**
 * Whether what this browser remembers for a cheer is the listener's own choice, which comes before
 * the file's videos: a record says so itself (`custom`), and a record from before files had videos
 * counts only when it is not one of the file's videos at the file's start — a video loaded as the
 * file had it is not a choice of its own.
 */
function isCustomRecord(record, fileVideos) {
  if (!record || !record.link) return false;
  if (typeof record.custom === 'boolean') return record.custom;
  return !matchesFile(record.link, recordStart(record), fileVideos);
}

/** Whether a link at a song start is exactly one of the file's videos. */
function matchesFile(link, start, fileVideos) {
  return (Array.isArray(fileVideos) ? fileVideos : []).some(video => sameVideo(video, link) && sameStart(fileStart(video), start));
}

module.exports = {
  parseVideoLink, videoWatchURL, bilibiliEmbedURL, YOUTUBE_FRAME_ORIGINS, BILIBILI_FRAME_ORIGINS,
  FILE_KINDS, FILE_START, MAX_FILE_VIDEOS, linkFromFile, fileStart, fileEntry, sameVideo, withFileVideo, loadedSongStart, recordStart, isCustomRecord, matchesFile,
};
