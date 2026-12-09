'use strict';
// Shared by the browser editor and its tests. Only validated fields reach the output URLs.
const YOUTUBE_FRAME_ORIGINS = Object.freeze(['https://www.youtube.com', 'https://www.youtube-nocookie.com']);
const BILIBILI_FRAME_ORIGINS = Object.freeze(['https://player.bilibili.com', 'https://www.bilibili.com']);
// niconico: its embed player is one origin, and every message to and from it is checked against it.
const NICONICO_FRAME_ORIGIN = 'https://embed.nicovideo.jp';
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com', 'youtu.be']);
const BILIBILI_HOSTS = new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com']);
// nico.ms carries the id in its path (nico.ms/sm9), so it is read like a watch page, not as a short link.
const NICONICO_HOSTS = new Set(['nicovideo.jp', 'www.nicovideo.jp', 'sp.nicovideo.jp', 'embed.nicovideo.jp', 'nico.ms']);
const SHORT_HOSTS = new Set(['b23.tv', 'bili2233.cn', 'youtube.app.goo.gl', 'goo.gl', 't.co', 'bit.ly', 'tinyurl.com']);
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const BVID = /^BV[0-9A-Za-z]{10}$/;
const AID = /^[1-9][0-9]{0,14}$/;
// A niconico video: sm (user upload), so (channel) or nm (old movie maker), then its number.
const NICONICO_ID = /^(?:sm|so|nm)[1-9][0-9]{0,11}$/;
/** The platforms whose player reports its own position, so the editor's time follows the video. */
const FOLLOWED_PLATFORMS = Object.freeze(['youtube', 'niconico']);
const followsByAPI = link => !!link && FOLLOWED_PLATFORMS.includes(link.platform);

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
  if (NICONICO_HOSTS.has(host)) {
    const id = (host === 'nico.ms' ? /^\/([^/]+)$/ : /^\/watch\/([^/]+)\/?$/).exec(path)?.[1];
    if (!matches(id, NICONICO_ID)) return unsupported();
    return { ok: true, platform: 'niconico', id, start: parseStart(params.get('from'), true) };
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
    if (platform === 'niconico') {
      const { id } = link;
      return matches(id, NICONICO_ID) ? { platform, id, start } : null;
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
  if (video.platform === 'niconico') {
    return 'https://www.nicovideo.jp/watch/' + video.id + (video.start ? '?from=' + video.start : '');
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

/**
 * niconico's embed player with its message interface turned on (`jsapi=1`), answering as `playerId`
 * (letters, digits and dashes only); `from` opens it at a whole second. Only these three parameters
 * have any effect on the embed (github.com/piro0919/niconico-embed-player, checked 2026-10).
 */
function niconicoEmbedURL(link, options = {}) {
  const video = checkedLink(link);
  if (video?.platform !== 'niconico') return null;
  let start = video.start, playerId = '1';
  try {
    if (validStart(options?.start)) start = options.start;
    if (typeof options?.playerId === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(options.playerId)) playerId = options.playerId;
  } catch {
    // Unreadable options fall back to the link's own.
  }
  const params = new URLSearchParams({ jsapi: '1', playerId });
  if (start > 0) params.set('from', start);
  return NICONICO_FRAME_ORIGIN + '/watch/' + video.id + '?' + params;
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
    if (platform === 'niconico') return matches(id, NICONICO_ID) && entry.page == null ? { ok: true, platform, id, start: null } : null;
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
  if (video.platform === 'youtube' || video.platform === 'niconico') entry = { platform: video.platform, id: video.id };
  else if (video.bvid) entry = { platform: 'bilibili', id: video.bvid, ...(video.page > 1 ? { page: video.page } : {}) };
  else return null;
  entry.start = Math.round(start * 1000) / 1000 || 0;
  if (FILE_KINDS.includes(kind)) entry.kind = kind;
  return entry;
}

/** Which video a file entry or a link names; two with the same identity are the same video. */
function identity(value) {
  if (!value || typeof value !== 'object') return null;
  if (followsByAPI(value)) return typeof value.id === 'string' ? value.platform + ':' + value.id : null;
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
 * Where the song's 0 s is in a loaded video (null while there is none to say). YouTube and niconico, and Bilibili
 * while the visitor's own script reports its position (`synced`): the start the editor's
 * time runs on now (`videoOffset`), marked or nudged alike, so what is heard, remembered and written
 * are one value. Bilibili timed by hand: the start it was loaded with ("提前 / 推后" there corrects
 * when the listener pressed "开始"; the page cannot read the player's position).
 */
function loadedSongStart(video, videoOffset) {
  if (!video || !video.link) return null;
  if (followsByAPI({ platform: video.mode }) || (video.mode === 'bilibili' && video.synced === true)) {
    return video.loading ? null : validFileStart(videoOffset) ? videoOffset : 0;
  }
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
  if (followsByAPI(record.link)) return validFileStart(record.offset) ? record.offset : 0;
  if (validFileStart(record.songStart)) return record.songStart;
  return validFileStart(record.start) ? record.start : 0;
}

/** Records written since the page stopped loading a file's video at 0 when it was pasted (2026-12-03) say so. */
const RECORD_VERSION = 2;

/** A remembered video whose start was never set: at the song's 0 s and never marked with "设为起点" / "对齐首句". */
const unaligned = record => record.marked !== true && recordStart(record) === 0;

/**
 * Whether what this browser remembers for a cheer is the listener's own choice, which comes before
 * the file's videos: a record says so itself (`custom`), and a record from before files had videos
 * counts only when it is not one of the file's videos at the file's start — a video loaded as the
 * file had it is not a choice of its own.
 */
function isCustomRecord(record, fileVideos) {
  if (!record || !record.link) return false;
  // Older versions started a pasted video the file also has at 0 and saved it as the listener's own choice.
  // 这类旧记录（没有 v: 2、起点 0、没标记）在文件给了同一视频时照文件来；新记录照它自己说的，特意定在 0 也算自己的。
  if (record.v !== RECORD_VERSION && unaligned(record) && (Array.isArray(fileVideos) ? fileVideos : []).some(video => sameVideo(video, record.link))) return false;
  if (typeof record.custom === 'boolean') return record.custom;
  return !matchesFile(record.link, recordStart(record), fileVideos);
}

/** Whether a link at a song start is exactly one of the file's videos. */
function matchesFile(link, start, fileVideos) {
  return (Array.isArray(fileVideos) ? fileVideos : []).some(video => sameVideo(video, link) && sameStart(fileStart(video), start));
}

/**
 * Which of the file's videos was used with this cheer last time: the index in `fileVideos` of the
 * remembered video, when the record is the file's own video rather than the listener's choice
 * (`isCustomRecord`, which is offered on its own); -1 otherwise, also for a video the file no longer has.
 * A record that says it is the file's (`custom: false`) is matched by video alone, so a start the author
 * later changed is still offered at the file's start; an older record without `custom` must also match
 * the start, or it counts as the listener's own.
 */
function lastFileVideo(record, fileVideos) {
  if (!record || typeof record !== 'object' || !Array.isArray(fileVideos) || isCustomRecord(record, fileVideos)) return -1;
  return fileVideos.findIndex(video => sameVideo(video, record.link));
}

/**
 * What a link pasted in the video dialog loads at (a video the file has should not start at 0):
 * - `{ kind: 'saved' }`: this cheer's remembered video when it is the same one and the listener's own choice,
 *   or when the file does not have it;
 * - `{ kind: 'file', index }`: the file's video at the file's start;
 * - `{ kind: 'plain' }`: the link as pasted.
 * Only for a newly pasted link with no start of its own (no YouTube `t=`, Bilibili start box left empty); when the
 * dialog was opened to change a loaded Bilibili video's start (`changing`), an empty box means from the top.
 */
function pastedVideoChoice({ link, typedStart = null, changing = false, saved = null, fileVideos = [] } = {}) {
  const plain = { kind: 'plain' };
  if (!link || changing || typedStart !== null || link.start) return plain;
  const files = Array.isArray(fileVideos) ? fileVideos : [];
  const index = files.findIndex(video => sameVideo(video, link));
  if (saved && saved.link && sameVideo(saved.link, link) && (index < 0 || isCustomRecord(saved, files))) return { kind: 'saved' };
  return index >= 0 ? { kind: 'file', index } : plain;
}

// "对齐首句": the maker presses when the first sung line begins in the video, and the video's start
// (`videos[].start`, the song's 0 s in the video) becomes that video position minus the line's
// time on the song's clock. Nothing else moves: cheers, word times and lyric times stay as they are.

// Credit lines that lyric sites put before the song ("作词：…", "Lyrics by …", "編曲 / …").
const CREDIT_LINE = /^[\s([（【「『]*(?:作词|作詞|作曲|编曲|編曲|词|詞|曲|演唱|歌手|原唱|翻唱|制作人?|製作|监制|監製|混音|混缩|录音|録音|和声|和聲|吉他|贝斯|鼓|弦乐|出品|发行|發行|OP|SP|ISRC|작사|작곡|편곡|보컬|프로듀서|프로듀싱|믹싱|마스터링|녹음|코러스|lyrics?|lyricist|written|composer|composed|compose|arranger|arranged|arrangement|music|vocals?|singer|producer|produced|mix(?:ed|ing)?(?: engineer)?|mastering|mastered|recording|recorded)(?:(?:\s*by)?[\s)）】」』]*[:：/／]|\s+by\s+(?!.*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])\S)/iu;
// Credit lines with no separator at all, as Japanese and Korean sites write them. Only these multi-character
// labels count, and only in forms a sung line does not take:
// - two labels or more ("作詞・作曲 X", "作詞作曲 X", "작사/작곡 X"), or one with "by" ("편곡 By 홍길동"), then a short name;
// - one label in brackets ("（作曲 鈴木）");
// - one label, a space and a single short name: no space inside it, not ending in hiragana (a particle or a verb,
//   "作詞 あなたへ"), a Korean name of 2–4 syllables not ending as a sentence does ("작곡 해볼까"), a Chinese one of
//   at most 4 characters. A sung line that merely starts with a label ("작곡 수업은 끝났어") stays sung.
const COMBINED_CREDIT_LINE = /^[\s([（【「『]*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡)(?:(?:\s*[・·&,，、/／+]?\s*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡))+(?:\s+by)?|\s+by)\s+\S.{0,40}$/iu;
const BRACKETED_CREDIT_LINE = /^\s*[([（【「『]\s*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡)\s+[^)\]）】」』]{1,24}[)\]）】」』]\s*$/u;
const SINGLE_CREDIT_LINE = /^\s*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡)\s+(\S{1,12})\s*$/u;
/** Whether a line is a credit with no separator (the forms above). */
function isBareCredit(value) {
  if (COMBINED_CREDIT_LINE.test(value) || BRACKETED_CREDIT_LINE.test(value)) return true;
  const match = SINGLE_CREDIT_LINE.exec(value);
  if (!match) return false;
  const name = match[1];
  if (/\p{Script=Hiragana}$/u.test(name)) return false;
  if (/\p{Script=Hangul}/u.test(name)) return /^\p{Script=Hangul}{2,4}$/u.test(name) && !/[다요까어아지해네게고며면서야래자죠니라]$/u.test(name);
  if (/^\p{Script=Han}+$/u.test(name)) return [...name].length <= 4;
  return true;
}
// Any short "label：name" line ("混音师：…", "Guitar：…", "母带：…"): a label of at most 8 characters with no
// sentence punctuation (or up to 24 Latin letters and spaces, "Programming"), then a colon and something after. Sung lines rarely take this shape.
const LABEL_LINE = /^(?:[^\s:：,，.。!！?？、「」『』()（）]{1,8}|[A-Za-z][A-Za-z &'-]{0,23})[ \t]*[:：][ \t]*\S/u;
// Platform notices that some lyric sites put in the lyrics ("…享有本翻译作品的著作权").
const NOTICE_LINE = /著作权|著作權|版权所有|版權所有|未经许可|未經許可|享有本|copyright|all rights reserved/i;
// What is left of an instrumental mark once its brackets and symbols are gone ("（間奏）", "♪ Intro ♪").
const INSTRUMENTAL_WORD = /^(?:前奏|間奏|间奏|後奏|后奏|伴奏|イントロ|アウトロ|インスト|純音楽|纯音乐.*|instrumental|inst|music|intro|interlude|outro|solo|guitar solo|break|bgm)$/i;
// Brackets, music signs, dots, dashes and the like; with spaces removed, a line of only these is not sung.
const NOT_SUNG_MARKS = /[\s()（）[\]［］【】「」『』〈〉《》<>＜＞{}♪♫♬♩・･·.。,，、…‥~〜～\-—–―_*＊#＃!！?？:：/／|｜"'“”‘’]/gu;

const lineSongText = text => (typeof text === 'string' ? text.normalize('NFKC').trim() : '');

/** "A - B", "A / B", "A｜B" and the like: the whole line is the two names with a separator between. */
function isPair(value, first, second) {
  if (!value.startsWith(first) || !value.endsWith(second) || value.length <= first.length + second.length) return false;
  const between = value.slice(first.length, value.length - second.length).trim();
  return /^[-–—~〜～/／|｜:：·・]+$/u.test(between);
}

/**
 * Whether a lyric line's text is sung: not blank, not a credit line, not an instrumental mark, and not
 * the "title - artist" line some files open with (when `meta` gives both).
 */
function isSungText(text, meta) {
  const value = lineSongText(text);
  const bare = value.replace(NOT_SUNG_MARKS, '');
  if (!bare || CREDIT_LINE.test(value) || isBareCredit(value) || LABEL_LINE.test(value) || NOTICE_LINE.test(value) || INSTRUMENTAL_WORD.test(bare)) return false;
  const title = lineSongText(meta && meta.ti), artist = lineSongText(meta && meta.ar);
  if (title && artist && (isPair(value, title, artist) || isPair(value, artist, title))) return false;
  return true;
}

/**
 * The first sung line of synced lyrics (lib/lyrics.js model; times on the song's clock): `{ index,
 * start, text }`, or null when the lyrics have none with a usable time. Its start is where its first
 * timed word with text begins, when the line has word times; else the line's own start.
 */
function firstSungLine(lyrics) {
  const lines = lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line || !Number.isFinite(line.start) || line.start < 0 || !isSungText(line.text, lyrics.meta)) continue;
    const word = Array.isArray(line.words)
      ? line.words.find(item => item && Number.isFinite(item.start) && item.start >= 0 && lineSongText(item.text)) : null;
    return { index, start: word ? word.start : line.start, text: lineSongText(line.text) };
  }
  return null;
}

/**
 * The video start from one press. `videoPosition` is where the video was when pressed (its own
 * seconds); `lineStart` is where the press belongs on the song's clock (the first sung line's start,
 * or 0 for "设为起点"); while playing, `lag` (the listener's reaction time, wall seconds) comes off once,
 * scaled by the playback `rate` because the video ran on at that rate meanwhile; paused, pass lag 0.
 *
 * Order: everything is subtracted unrounded (position − lag × rate − lineStart); the sum is rounded
 * once to the millisecond, which only clears floating-point noise, and then to the tenth of a second a
 * press is good to (half away from zero). Null when an input is not a number or the start would fall
 * outside the format's range (FILE_START).
 */
function startFromPress({ videoPosition, lineStart = 0, lag = 0, rate = 1 } = {}) {
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1;
  const late = Number.isFinite(lag) && lag > 0 ? lag * speed : 0;
  if (!Number.isFinite(videoPosition) || !Number.isFinite(lineStart)) return null;
  const raw = videoPosition - late - lineStart;
  // Whole milliseconds first (an integer), then whole tenths from that integer: no division by 0.1.
  const tenths = Math.round(Math.round(Math.abs(raw) * 1000) / 100);
  const start = (Math.sign(raw) * tenths) / 10 || 0;
  return validFileStart(start) ? start : null;
}

module.exports = {
  isSungText, firstSungLine, startFromPress,
  YOUTUBE_ID, parseVideoLink, videoWatchURL, bilibiliEmbedURL, YOUTUBE_FRAME_ORIGINS, BILIBILI_FRAME_ORIGINS,
  niconicoEmbedURL, NICONICO_FRAME_ORIGIN, FOLLOWED_PLATFORMS, followsByAPI,
  FILE_KINDS, FILE_START, MAX_FILE_VIDEOS, linkFromFile, fileStart, fileEntry, sameVideo, withFileVideo, loadedSongStart, recordStart, isCustomRecord, matchesFile, lastFileVideo, RECORD_VERSION, pastedVideoChoice,
};
