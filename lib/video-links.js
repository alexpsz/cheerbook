'use strict'; // Shared by the browser editor and its tests. Only validated fields reach the output URLs.
const {
  VIDEO_KINDS: FILE_KINDS,
  VIDEO_START: FILE_START,
  MAX_VIDEOS: MAX_FILE_VIDEOS,
  YOUTUBE_ID,
  validID,
  validPage,
  validFileStart,
  videoKey,
} = require('./cheer').videoRules();
const AID = /^[1-9][0-9]{0,14}$/;
/** The platforms whose player reports its own position, so the editor's time follows the video. */
const FOLLOWED_PLATFORMS = Object.freeze(['youtube', 'niconico']),
  followsByAPI = link => !!link && FOLLOWED_PLATFORMS.includes(link.platform);
const validStart = value => Number.isInteger(value) && value >= 0 && value <= FILE_START.max;
const matches = (value, pattern) => typeof value === 'string' && pattern.test(value);
const idLink = (platform, id, start) => (validID(platform, id) ? { ok: true, platform, id, start } : null);
/** Snapshot each caller-controlled field once, so the builders use exactly the values checked. */ function checkedLink(
  link
) {
  try {
    if (!link || typeof link !== 'object' || Array.isArray(link) || link.ok !== true) return null;
    const { platform, start } = link;
    if (start !== null && !validStart(start)) return null;
    if (FOLLOWED_PLATFORMS.includes(platform)) return idLink(platform, link.id, start);
    if (platform !== 'bilibili') return null;
    const { bvid, aid, page } = link;
    if (!validPage(page)) return null;
    const hasBvid = aid === null && validID('bilibili', bvid),
      hasAid = bvid === null && matches(aid, AID);
    return !hasBvid && !hasAid ? null : { platform, bvid, aid, page, start };
  } catch {
    return null;
  }
}
function videoWatchURL(link) {
  const video = checkedLink(link);
  if (!video) return null;
  const { platform, id, start } = video;
  if (platform === 'youtube')
    return 'https://www.youtube.com/watch?v=' + id + (start === null ? '' : '&t=' + start + 's');
  if (platform === 'niconico') return 'https://www.nicovideo.jp/watch/' + id + (start ? '?from=' + start : '');
  const url = new URL('https://www.bilibili.com/video/' + (video.bvid ?? 'av' + video.aid) + '/');
  if (video.page > 1) url.searchParams.set('p', video.page);
  if (start !== null) url.searchParams.set('t', start);
  return url.href;
}
const startOrZero = value => (validFileStart(value) ? value : 0);
/** A file's entry as a link the builders above take (its start left out), or null when it is not one this page can play. */
function linkFromFile(entry) {
  try {
    if (!entry || typeof entry !== 'object') return null;
    const { platform, id } = entry;
    if (FOLLOWED_PLATFORMS.includes(platform)) {
      const link = idLink(platform, id, null);
      return link && platform === 'niconico' && entry.page != null ? null : link;
    }
    if (platform !== 'bilibili' || !validID(platform, id)) return null;
    const page = entry.page ?? 1;
    return validPage(page) ? { ok: true, platform, bvid: id, aid: null, page, start: null } : null;
  } catch {
    return null;
  }
}
/** Where the song's 0 s is in a file's entry (0 when it does not say). */ const fileStart = entry =>
  startOrZero(entry?.start);
/** A file can carry a Bilibili BV id and part number. Its other platforms carry only an id. */ function fileFields(
  video,
  start,
  kind
) {
  const id = video.platform === 'bilibili' ? video.bvid : video.id;
  if (!id) return null;
  const entry = { platform: video.platform, id };
  if (video.platform === 'bilibili' && video.page > 1) entry.page = video.page;
  entry.start = start;
  if (FILE_KINDS.includes(kind)) entry.kind = kind;
  return entry;
}
/** Keep the published start exactly as written when projecting a file's video onto a song card. */
function cardEntry(entry) {
  const video = linkFromFile(entry);
  return video && fileFields(video, fileStart(entry), entry.kind);
}
/** Write a newly attached video with its measured start rounded to the millisecond. */ function fileEntry(
  link,
  start,
  kind = null
) {
  const video = checkedLink(link);
  return video && validFileStart(start) ? fileFields(video, Math.round(start * 1000) / 1000 || 0, kind) : null;
}
/** Which video a file entry or a link names; two with the same identity are the same video. */ function identity(
  value
) {
  if (!value || typeof value !== 'object') return null;
  if (followsByAPI(value)) return typeof value.id === 'string' ? videoKey(value) : null;
  if (value.platform !== 'bilibili') return null;
  const id = typeof value.bvid === 'string' ? value.bvid : value.ok === true ? null : value.id;
  if (typeof id === 'string') return videoKey({ platform: 'bilibili', id, page: value.page });
  return typeof value.aid === 'string' ? `bilibili-av:${value.aid}:${value.page ?? 1}` : null;
}
function sameVideo(a, b) {
  const id = identity(a);
  return id !== null && id === identity(b);
}
function findFileVideo(files, link, accept = null) {
  const id = identity(link);
  return id === null || !Array.isArray(files)
    ? -1
    : files.findIndex(entry => identity(entry) === id && (!accept || accept(entry)));
}
const sameStart = (a, b) => Math.abs(a - b) < 0.0005;
/** Replace a matching video in place, inheriting any omitted kind. Only appending needs free space. */ function withFileVideo(
  videos,
  entry
) {
  const list = Array.isArray(videos) ? videos.slice() : [],
    at = findFileVideo(list, entry);
  if (at < 0) {
    if (list.length >= MAX_FILE_VIDEOS) return null;
    list.push(entry);
  } else {
    const kind = entry.kind ?? list[at].kind;
    list[at] = { ...entry, ...(kind ? { kind } : {}) };
  }
  return { videos: list, replaced: at >= 0 };
}
const followsPlayer = video =>
  !!video && (FOLLOWED_PLATFORMS.includes(video.mode) || (video.mode === 'bilibili' && video.synced === true));
function loadedSongStart(video, videoOffset) {
  // Synced players use live offsets. Manual Bilibili measures the tap from the initial start.
  if (!video?.link) return null;
  if (followsPlayer(video)) return video.loading ? null : startOrZero(videoOffset);
  return video.mode === 'bilibili' ? startOrZero(video.songStart ?? video.start) : null;
}
/** API players store their offset. Manual playback can remember a negative song start. */ function recordStart(
  record
) {
  if (!record?.link) return 0;
  if (followsByAPI(record.link)) return startOrZero(record.offset);
  return validFileStart(record.songStart) ? record.songStart : fileStart(record);
}
/** Records written since the page stopped loading a file's video at 0 when it was pasted (2026-12-03) say so. */ const RECORD_VERSION = 2;
/** A version-one unmarked zero was written automatically when pasting a file video. */ function isCustomRecord(
  record,
  files
) {
  if (!record?.link) return false;
  if (
    record.v !== RECORD_VERSION &&
    record.marked !== true &&
    recordStart(record) === 0 &&
    findFileVideo(files, record.link) >= 0
  )
    return false;
  return typeof record.custom === 'boolean' ? record.custom : !matchesFile(record.link, recordStart(record), files);
}
function matchesFile(link, start, files) {
  return findFileVideo(files, link, entry => sameStart(fileStart(entry), start)) >= 0;
}
/** A file choice follows its original video even when the author changes the start. */ function recordChoice(
  record,
  files
) {
  const own = isCustomRecord(record, files);
  return { own, index: !own && record && typeof record === 'object' ? findFileVideo(files, record.link) : -1 };
}
const lastFileVideo = (record, files) => recordChoice(record, files).index;
/** An explicit start or a restarted player uses the pasted link. Otherwise restore its saved or file alignment. */
function pastedVideoChoice({ link, typedStart = null, changing = false, saved = null, fileVideos = [] } = {}) {
  const plain = { kind: 'plain' };
  if (!link || changing || typedStart !== null || link.start) return plain;
  const index = findFileVideo(fileVideos, link);
  if (saved?.link && sameVideo(saved.link, link) && (index < 0 || isCustomRecord(saved, fileVideos)))
    return { kind: 'saved' };
  return index >= 0 ? { kind: 'file', index } : plain;
}
module.exports = {
  validID,
  validPage,
  validFileStart,
  validStart,
  matches,
  idLink,
  checkedLink,
  YOUTUBE_ID,
  videoWatchURL,
  FOLLOWED_PLATFORMS,
  followsByAPI,
  followsPlayer,
  FILE_KINDS,
  FILE_START,
  MAX_FILE_VIDEOS,
  linkFromFile,
  fileStart,
  fileEntry,
  cardEntry,
  sameVideo,
  withFileVideo,
  loadedSongStart,
  recordStart,
  recordChoice,
  isCustomRecord,
  matchesFile,
  lastFileVideo,
  RECORD_VERSION,
  pastedVideoChoice,
};
