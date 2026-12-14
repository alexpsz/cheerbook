'use strict'; // Parsing pasted links, embedding players and aligning the first sung line are editor-only.
const {
  validID,
  validPage,
  validFileStart,
  validStart,
  matches,
  idLink,
  checkedLink,
  ...links
} = require('./video-links');
const YOUTUBE_FRAME_ORIGINS = Object.freeze(['https://www.youtube.com', 'https://www.youtube-nocookie.com']);
const BILIBILI_FRAME_ORIGINS = Object.freeze(['https://player.bilibili.com', 'https://www.bilibili.com']);
// niconico: its embed player is one origin, and every message to and from it is checked against it.
const NICONICO_FRAME_ORIGIN = 'https://embed.nicovideo.jp';
const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'www.youtube-nocookie.com',
  'youtu.be',
]);
const BILIBILI_HOSTS = new Set(['bilibili.com', 'www.bilibili.com', 'm.bilibili.com']);
const NICONICO_HOSTS = new Set([
  'nicovideo.jp',
  'www.nicovideo.jp',
  'sp.nicovideo.jp',
  'embed.nicovideo.jp',
  'nico.ms',
]); // nico.ms paths carry IDs.
const SHORT_HOSTS = new Set(['b23.tv', 'bili2233.cn', 'youtube.app.goo.gl', 'goo.gl', 't.co', 'bit.ly', 'tinyurl.com']);
const unsupported = () => ({ ok: false, reason: 'unsupported' });
function parseStart(text, allowFraction) {
  if (!text) return null;
  const number = (allowFraction ? /^(\d+)(?:\.\d+)?$/ : /^(\d+)$/).exec(text); // Drop fraction as text to avoid rounding up near the next second.
  if (number) return validStart(+number[1]) ? +number[1] : null;
  const units = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(text);
  if (!units) return null;
  const [, hours = 0, minutes = 0, rest = 0] = units,
    seconds = Number(hours) * 3600 + Number(minutes) * 60 + Number(rest);
  return validStart(seconds) ? seconds : null;
}
function parseVideoLink(text) {
  if (typeof text !== 'string') return unsupported();
  const input = text.trim();
  const parts = /^(?:https?:\/\/)?[a-z0-9.-]+(?::\d+)?(\/[^?#]*)?(?=[?#]|$)/i.exec(input); // Read before URL rewrites dot segments and backslashes.
  if (!parts || /[\t\r\n]/.test(input)) return unsupported();
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(input) ? input : 'https://' + input);
  } catch {
    return unsupported();
  }
  if (url.port) return unsupported(); // URL omits the default port for its scheme.
  const { hostname: host, searchParams: params } = url;
  if (SHORT_HOSTS.has(host.replace(/^www\./, ''))) return { ok: false, reason: 'shortLink' };
  const path = parts[1] || '';
  if (YOUTUBE_HOSTS.has(host)) {
    const id =
      host === 'youtu.be'
        ? path.slice(1)
        : path === '/watch'
          ? params.get('v')
          : /^\/(?:shorts|live|embed|v)\/([^/]+)$/.exec(path)?.[1];
    return idLink('youtube', id, parseStart(params.get('t') ?? params.get('start'), false)) ?? unsupported();
  }
  if (NICONICO_HOSTS.has(host)) {
    const id = (host === 'nico.ms' ? /^\/([^/]+)$/ : /^\/watch\/([^/]+)\/?$/).exec(path)?.[1];
    return idLink('niconico', id, parseStart(params.get('from'), true)) ?? unsupported();
  }
  if (!BILIBILI_HOSTS.has(host)) return unsupported();
  const code = /^\/video\/([^/]+)\/?$/.exec(path)?.[1];
  if (!code) return unsupported();
  const bvid = validID('bilibili', code) ? code : null,
    aid = /^av(\d{1,15})$/i.exec(code)?.[1].replace(/^0+/, '') || null;
  if (!bvid && !aid) return unsupported();
  const p = params.get('p'),
    page = matches(p, /^\d+$/) ? Number(p) : 1;
  return {
    ok: true,
    platform: 'bilibili',
    bvid,
    aid,
    page: validPage(page) ? page : 1,
    start: parseStart(params.get('t'), true),
  };
}
function embedURL(platform, link, options) {
  const video = checkedLink(link);
  if (video?.platform !== platform) return null;
  const nico = platform === 'niconico';
  let start = video.start,
    playerId = '1';
  try {
    const override = options?.start;
    if (validStart(override)) start = override;
    const id = nico && options?.playerId;
    if (matches(id, /^[A-Za-z0-9-]{1,40}$/)) playerId = id;
  } catch {
    /* Keep the last validated values if an option cannot be read. */
  }
  const params = new URLSearchParams(
    nico
      ? { jsapi: '1', playerId }
      : { ...(video.bvid ? { bvid: video.bvid } : { aid: video.aid }), p: video.page, autoplay: '0', danmaku: '0' }
  );
  if (start > 0) params.set(nico ? 'from' : 't', start);
  return (
    (nico ? NICONICO_FRAME_ORIGIN + '/watch/' + video.id : 'https://player.bilibili.com/player.html') + '?' + params
  );
}
const bilibiliEmbedURL = (link, options = {}) => embedURL('bilibili', link, options),
  niconicoEmbedURL = (link, options = {}) => embedURL('niconico', link, options);
// Align the first sung line to the maker’s press on the video clock.
// Credit lines that lyric sites put before the song ("作词：…", "Lyrics by …", "編曲 / …").
const CREDIT_LINE =
  /^[\s([（【「『]*(?:作词|作詞|作曲|编曲|編曲|词|詞|曲|演唱|歌手|原唱|翻唱|制作人?|製作|监制|監製|混音|混缩|录音|録音|和声|和聲|吉他|贝斯|鼓|弦乐|出品|发行|發行|OP|SP|ISRC|작사|작곡|편곡|보컬|프로듀서|프로듀싱|믹싱|마스터링|녹음|코러스|lyrics?|lyricist|written|composer|composed|compose|arranger|arranged|arrangement|music|vocals?|singer|producer|produced|mix(?:ed|ing)?(?: engineer)?|mastering|mastered|recording|recorded)(?:(?:\s*by)?[\s)）】」』]*[:：/／]|\s+by\s+(?!.*[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])\S)/iu;
// Accept joined credit labels or a short name, but exclude sentence endings so sung lines like “작곡 수업은 끝났어” survive.
const COMBINED_CREDIT_LINE =
  /^[\s([（【「『]*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡)(?:(?:\s*[・·&,，、/／+]?\s*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡))+(?:\s+by)?|\s+by)\s+\S.{0,40}$/iu;
const BRACKETED_CREDIT_LINE =
  /^\s*[([（【「『]\s*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡)\s+[^)\]）】」』]{1,24}[)\]）】」』]\s*$/u;
const SINGLE_CREDIT_LINE = /^\s*(?:作詞|作曲|編曲|作词|编曲|작사|작곡|편곡)\s+(\S{1,12})\s*$/u;
/** Whether a line is a credit with no separator (the forms above). */ function isBareCredit(value) {
  if (COMBINED_CREDIT_LINE.test(value) || BRACKETED_CREDIT_LINE.test(value)) return true;
  const match = SINGLE_CREDIT_LINE.exec(value);
  if (!match) return false;
  const name = match[1];
  if (/\p{Script=Hiragana}$/u.test(name)) return false;
  if (/\p{Script=Hangul}/u.test(name))
    return /^\p{Script=Hangul}{2,4}$/u.test(name) && !/[다요까어아지해네게고며면서야래자죠니라]$/u.test(name);
  return !/^\p{Script=Han}+$/u.test(name) || [...name].length <= 4;
}
// Credit labels before a colon and value allow ≤8 unpunctuated characters or ≤24 Latin letters and spaces.
const LABEL_LINE = /^(?:[^\s:：,，.。!！?？、「」『』()（）]{1,8}|[A-Za-z][A-Za-z &'-]{0,23})[ \t]*[:：][ \t]*\S/u;
const NOTICE_LINE = /著作权|著作權|版权所有|版權所有|未经许可|未經許可|享有本|copyright|all rights reserved/i; // Lyric site copyright notices.
// What is left of an instrumental mark once its brackets and symbols are gone ("（間奏）", "♪ Intro ♪").
const INSTRUMENTAL_WORD =
  /^(?:前奏|間奏|间奏|後奏|后奏|伴奏|イントロ|アウトロ|インスト|純音楽|纯音乐.*|instrumental|inst|music|intro|interlude|outro|solo|guitar solo|break|bgm)$/i;
// Brackets, music signs, dots, dashes and the like; with spaces removed, a line of only these is not sung.
const NOT_SUNG_MARKS =
  /[\s()（）[\]［］【】「」『』〈〉《》<>＜＞{}♪♫♬♩・･·.。,，、…‥~〜～\-—–―_*＊#＃!！?？:：/／|｜"'“”‘’]/gu;
const lineSongText = text => (typeof text === 'string' ? text.normalize('NFKC').trim() : '');
/** "A - B", "A / B", "A｜B" and the like: the whole line is the two names with a separator between. */ function isPair(
  value,
  first,
  second
) {
  if (!value.startsWith(first) || !value.endsWith(second) || value.length <= first.length + second.length) return false;
  return /^[-–—~〜～/／|｜:：·・]+$/u.test(value.slice(first.length, value.length - second.length).trim());
}
/** A title line must include the artist too. The song title alone may be sung. */ function isSungText(text, meta) {
  const value = lineSongText(text),
    bare = value.replace(NOT_SUNG_MARKS, '');
  if (
    !bare ||
    CREDIT_LINE.test(value) ||
    isBareCredit(value) ||
    LABEL_LINE.test(value) ||
    NOTICE_LINE.test(value) ||
    INSTRUMENTAL_WORD.test(bare)
  )
    return false;
  const title = lineSongText(meta && meta.ti),
    artist = lineSongText(meta && meta.ar);
  return !(title && artist && (isPair(value, title, artist) || isPair(value, artist, title)));
}
/** Prefer the first nonblank timed word of the first sung line. Use the line start otherwise. */ function firstSungLine(
  lyrics
) {
  const lines = lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : [];
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (!line || !Number.isFinite(line.start) || line.start < 0 || !isSungText(line.text, lyrics.meta)) continue;
    const word = Array.isArray(line.words)
      ? line.words.find(item => item && Number.isFinite(item.start) && item.start >= 0 && lineSongText(item.text))
      : null;
    return { index, start: word ? word.start : line.start, text: lineSongText(line.text) };
  }
  return null;
}
/** Subtract reaction delay once at playback speed (zero while paused), then adjust for the lyric time. */
function startFromPress({ videoPosition, lineStart = 0, lag = 0, rate = 1 } = {}) {
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1,
    late = Number.isFinite(lag) && lag > 0 ? lag * speed : 0;
  if (!Number.isFinite(videoPosition) || !Number.isFinite(lineStart)) return null;
  const raw = videoPosition - late - lineStart;
  const tenths = Math.round(Math.round(Math.abs(raw) * 1000) / 100),
    start = (Math.sign(raw) * tenths) / 10 || 0; // Round to ms before tenths.
  return validFileStart(start) ? start : null;
}
module.exports = {
  ...links,
  parseVideoLink,
  isSungText,
  firstSungLine,
  startFromPress,
  bilibiliEmbedURL,
  niconicoEmbedURL,
  YOUTUBE_FRAME_ORIGINS,
  BILIBILI_FRAME_ORIGINS,
  NICONICO_FRAME_ORIGIN,
};
