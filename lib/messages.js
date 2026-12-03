'use strict';
// What a listener reads for each format issue (spec/README.md §7): a plain sentence, with the
// place named in words ("第 3 条应援") rather than the file's field names. Ported from Liveglow's
// CheerIssue.message and CheerIssue.place so the web editor and the app say the same things.
// Chinese here stays the source and the default. Another language passes its locale and its
// page's catalog; each issue reads `messages.issue.<code>` (lyricOverlap: `.text`, `.readings`, `.note`)
// with { detail }, and its place `messages.place.<kind>` with { n }, joined by `messages.place.join`
// with { place, sentence }. A word the catalog lacks is said in Chinese. The codes never change.
// i18n/zh-Hans/messages.json holds these sentences word for word as the translators' source
// (tests/submission-messages.test.js keeps the two the same); the Chinese here stays what Liveglow ports.
const I = require('./i18n');

const MAX_MEMBERS = 64;
const MAX_EVENTS = 2000;
const NAME_LIMIT = 32;
const MAX_VIDEOS = 4;

const LYRIC_TEXT = '文字和歌词重合了，分享的文件不能带歌词原文。如果是跟着歌词喊的 Call，在“这一条”勾选“跟唱这一句”；不是的话，换个写法。';
const LYRIC_READINGS = '读音和歌词重合了，分享的文件不能带歌词原文。如果是跟着歌词喊的 Call，在“这一条”勾选“跟唱这一句”，读音会一并去掉；不是的话，换个写法。';
const LYRIC_NOTE = '制作说明和歌词重合了，分享的文件不能带歌词原文，请删掉或改写。';

// How a niconico id is written (lib/cheer.js VIDEO_IDS): the videoID sentence and unusableVideo's share it.
const NICONICO_ID_RULE = 'niconico 是 sm、so 或 nm 后接 1 到 12 位数字、首位不是 0（如 sm9）';
// What `unusableVideo` (spec/README.md §7) says for the rule an entry broke (its detail), each with what to change.
const UNUSABLE_RULES = {
  videoID: `编号不对，${NICONICO_ID_RULE}`,
  videoPage: '分 P 只用于 Bilibili，niconico 视频不写分 P',
  videoStart: '歌曲起点超出了范围（视频的 −2 小时到 24 小时之间）',
  videoKind: '视频类型不对，请重新选择',
  duplicateVideo: '同一个视频写了两次，删掉其中一个',
};
const unusable = rule => `这个视频条目不能用：${rule}。已跳过这个视频，时间轴照常打开；改正后重新附带这个视频，或者删掉它。`;
const SENTENCES = {
  tooLarge: () => '文件太大了，应援文件不能超过 512 KB。',
  notJSON: () => '这不是有效的应援文件，内容无法读取。',
  duplicateKey: () => '文件里有重复的项目，无法确定该用哪一个，所以无法读取。',
  malformed: () => '文件里有内容缺失或格式不对，无法读取。',
  wrongFormat: () => '这不是映场的应援文件。',
  unsupportedVersion: detail => `这是新版映场制作的文件（第 ${detail} 版），请更新后再打开。`,
  lyricField: () => '文件里带有歌词内容。应援文件不能包含歌词，所以无法使用。',
  tooDeep: () => '文件结构太复杂，无法读取。',
  songTitle: () => '缺少歌名。',
  songArtist: () => '缺少歌手。',
  songDuration: () => '歌曲时长不对。',
  isrc: () => '歌曲的 ISRC 编号格式不对。',
  appleMusicID: () => '歌曲的 Apple Music 编号格式不对。',
  offset: () => '整体偏移不能超过前后 10 秒。',
  generator: () => '制作工具名称太长。',
  language: () => '内容语言没有写成可识别的语言标签（如 ja、ko、zh-Hans、en），已忽略。',
  tooManyMembers: () => `成员太多了，最多 ${MAX_MEMBERS} 位。`,
  memberID: () => '成员的内部编号格式不对。',
  duplicateMember: () => '有两位成员用了同一个内部编号。',
  memberName: () => '请填写成员名字（最多 32 个字）。',
  memberColor: () => '成员颜色不对，请重新选择。',
  tooManyEvents: () => `应援太多了，最多 ${MAX_EVENTS} 条。`,
  eventTime: () => '时间不对：开始不能早于 0 秒，且至少要有 0.05 秒长。',
  eventPastSongEnd: () => '结束时间超出了歌曲长度。',
  unknownMember: () => '指定的成员已经不在成员列表里，请重新选择。',
  partWithoutMember: () => '演唱段落需要选一位成员。',
  textRequired: () => '请填写文字。',
  textForbidden: () => '演唱段落不能写文字，唱词会从播放时的歌词显示。',
  textTooLong: detail => `文字太长了，最多 ${detail} 个字。`,
  echo: () => '“跟唱”只能用于 call，而且不能同时写文字。',
  slot: () => '名字的写法不对：请用 {name} 代表成员名字。',
  slotWithoutMember: () => '文字里有 {name}，请为这一条选一位成员。',
  mixRef: () => '引用的 MIX 不对，请重新选择。',
  steps: () => '逐词时间和文字对不上，请重新分配节拍。',
  eventName: () => `名称只能用于 MIX 或 call，最多 ${NAME_LIMIT} 个字，不能换行。`,
  authorMissing: () => '请填写作者名字，可以用昵称。',
  authorName: () => '作者名字最多 64 个字。',
  licenseRequired: () => '选了开放许可时，请写明许可名称。',
  url: () => '链接需要以 http:// 或 https:// 开头，并且是有效的网址。',
  retrievedDate: () => '日期请写成 2026-10-18 这样的格式。',
  sourceTitle: () => '来源说明太长了，最多 120 个字。',
  note: () => '说明太长了，最多 200 个字。',
  tooManyVideos: () => `对时视频太多了，最多 ${MAX_VIDEOS} 个。`,
  videoID: () => `视频编号不对：YouTube 是 11 位编号，Bilibili 是 BV 开头的编号，${NICONICO_ID_RULE}。`,
  videoPage: () => '分 P 只用于 Bilibili，须为 1 到 1000 的整数。',
  videoStart: () => '歌曲起点超出了范围（视频的 −2 小时到 24 小时之间）。',
  videoKind: () => '视频类型不对，请重新选择。',
  duplicateVideo: () => '同一个视频写了两次。',
  unknownKind: detail => `有一种这个版本不认识的应援（${detail}），已跳过。`,
  derivedMarkedOriginal: () => '这份谱列出了转载来源。请为转载版本填写授权情况，自己打轴时可将参考资料填入参考链接。',
  // Says how to fix the overlap where it is (cheer text, readings or note), not just "rewrite it".
  lyricOverlap: (_, issue) => /^events\[\d+\]\.readings/.test(issue.path || '') ? LYRIC_READINGS
    : (issue.path || '').startsWith('credits.note') ? LYRIC_NOTE : LYRIC_TEXT,
  lyricsUnchecked: () => '未能核对歌词，确认文件里没有歌词原文后再分享。',
  readings: () => '读音和文字对不上，已忽略这一条的读音，会按文字重新生成。',
  unknownPlatform: detail => `有一个这个版本不认识的视频平台（${detail}），已跳过这个视频。`,
  unusableVideo: detail => unusable(Object.hasOwn(UNUSABLE_RULES, detail) ? UNUSABLE_RULES[detail] : `不合格式（${detail}）`),
};

/** The index in `path` after `prefix[`, as in `events[3]…`, or null. */
function indexAfter(path, prefix) {
  const match = new RegExp('^' + prefix.replace(/[.[\]]/g, '\\$&') + '\\[(\\d+)\\]').exec(path || '');
  return match ? Number(match[1]) : null;
}

const PLACES = {
  event: n => `第 ${n} 条应援`,
  member: n => `第 ${n} 位成员`,
  source: n => `第 ${n} 个来源`,
  reference: n => `第 ${n} 个参考资料`,
  video: n => `第 ${n} 个对时视频`,
  authorURL: n => `第 ${n} 位作者的链接`,
};
/** Which row the issue is about, `{ kind, n }` (n counts from 1), or null where the sentence says it. */
function placeOf(issue) {
  let i = indexAfter(issue.path, 'events');
  if (i !== null) return { kind: 'event', n: i + 1 };
  if ((i = indexAfter(issue.path, 'members')) !== null) return { kind: 'member', n: i + 1 };
  if ((i = indexAfter(issue.path, 'credits.sources')) !== null) return { kind: 'source', n: i + 1 };
  if ((i = indexAfter(issue.path, 'credits.references')) !== null) return { kind: 'reference', n: i + 1 };
  if ((i = indexAfter(issue.path, 'videos')) !== null) return { kind: 'video', n: i + 1 };
  if ((i = indexAfter(issue.path, 'credits.authors')) !== null && issue.code === 'url') return { kind: 'authorURL', n: i + 1 };
  return null;
}

/** The catalog key of an issue's sentence in other languages. */
function sentenceKey(issue) {
  if (issue.code === 'unusableVideo') return 'messages.issue.unusableVideo' + (Object.hasOwn(UNUSABLE_RULES, issue.detail) ? '.' + issue.detail : '');
  if (issue.code !== 'lyricOverlap') return 'messages.issue.' + issue.code;
  const where = /^events\[\d+\]\.readings/.test(issue.path || '') ? 'readings' : (issue.path || '').startsWith('credits.note') ? 'note' : 'text';
  return 'messages.issue.lyricOverlap.' + where;
}
/** Whether to speak `locale` from `catalog`: another language than Chinese, given as a string, with a catalog. */
const translated = (locale, catalog) => typeof locale === 'string' && locale !== I.SOURCE_LOCALE && catalog !== null && typeof catalog === 'object' && !Array.isArray(catalog);
/** `key` from `catalog` in `locale`, or null when the catalog lacks it. */
const word = (catalog, key, params, locale) => (Object.hasOwn(catalog, key) && I.entryText(catalog[key]) ? I.format(catalog, key, params, { locale }) : null);

/** The place in words for the parts a listener edits row by row, or null where the sentence says it. */
function issuePlace(issue, locale = I.SOURCE_LOCALE, catalog = null) {
  const place = placeOf(issue);
  if (!place) return null;
  return (translated(locale, catalog) && word(catalog, 'messages.place.' + place.kind, { n: place.n }, locale)) || PLACES[place.kind](place.n);
}

/** The sentence alone, without the place (the editor's issue list shows the place on its own line). */
function issueSentence(issue, locale = I.SOURCE_LOCALE, catalog = null) {
  if (translated(locale, catalog)) {
    const text = word(catalog, sentenceKey(issue), { detail: issue.detail ?? '' }, locale);
    if (text !== null) return text;
  }
  return SENTENCES[issue.code] ? SENTENCES[issue.code](issue.detail, issue) : `问题：${issue.code}`;
}

/**
 * One sentence for an issue `{ code, path, detail? }`; unknown codes fall back to the code itself.
 * `locale` and `catalog` are optional; without them, or as Array.map passes its index and array, it is Chinese.
 */
function issueMessage(issue, locale = I.SOURCE_LOCALE, catalog = null) {
  const sentence = issueSentence(issue, locale, catalog);
  const place = issuePlace(issue, locale, catalog);
  if (!place) return sentence;
  return (translated(locale, catalog) && word(catalog, 'messages.place.join', { place, sentence }, locale)) || `${place}：${sentence}`;
}

// ---------------------------------------------------------------------------------------------
// What the submission service says. A refusal is { error, code, params?, issue? }:
// `error` is always Chinese (older pages read only that); the page says the code in its own language.

/** A reply's params kept to plain words and numbers, the only values a message may show. */
function replyParams(params) {
  if (params === null || typeof params !== 'object' || Array.isArray(params)) return {};
  return Object.fromEntries(Object.entries(params).filter(([, value]) => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))));
}
/** The catalog key for a refusal's code: messages.worker.<code>, or .<code>.<variant> when params name one. Null for a code that is not a plain word. */
function workerKey(code, params = {}) {
  if (typeof code !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(code)) return null;
  const variant = replyParams(params).variant;
  return 'messages.worker.' + code + (typeof variant === 'string' && /^[a-z][A-Za-z0-9]*$/.test(variant) ? '.' + variant : '');
}
// The issue sentences that name their detail (a version, a length, a kind, a platform): without it they cannot be said.
const DETAIL_CODES = Object.freeze(['unsupportedVersion', 'textTooLong', 'unknownKind', 'unknownPlatform', 'unusableVideo']);
const plainIssue = issue => issue !== null && typeof issue === 'object' && typeof issue.code === 'string' && Object.hasOwn(SENTENCES, issue.code) &&
  (issue.path === undefined || typeof issue.path === 'string') && (issue.detail === undefined || typeof issue.detail === 'string' || typeof issue.detail === 'number') &&
  (issue.detail !== undefined || !DETAIL_CODES.includes(issue.code));

/**
 * The sentence to show for a reply of the submission service in `locale`, from the page's `catalog`:
 * a format issue as the editor says it (issueMessage), another code as messages.worker.<code> with
 * the reply's params. When the catalog lacks the word, or the word needs a parameter the reply did not
 * bring, the service's own Chinese `error`. Null when the reply has neither.
 */
function workerMessage(reply, locale = I.SOURCE_LOCALE, catalog = null) {
  if (reply === null || typeof reply !== 'object') return null;
  const error = typeof reply.error === 'string' && reply.error.trim() ? reply.error : null;
  if (reply.code === 'issue' && plainIssue(reply.issue)) {
    const { code, path = '', detail } = reply.issue;
    return issueMessage(detail === undefined ? { code, path } : { code, path, detail }, locale, catalog);
  }
  const params = replyParams(reply.params);
  const key = workerKey(reply.code, params);
  if (key === null || catalog === null || typeof catalog !== 'object' || !Object.hasOwn(catalog, key)) return error;
  const text = I.entryText(catalog[key]);
  if (typeof text !== 'string' || !text || !I.placeholders(text).every(name => Object.hasOwn(params, name))) return error;
  return I.format(catalog, key, params, { locale });
}

// The challenge speaks the page's language (Turnstile's `language`: a language code, Chinese by region).
const CHALLENGE_LANGUAGES = Object.freeze({ 'zh-Hans': 'zh-cn', ja: 'ja', en: 'en', ko: 'ko' });
/** Turnstile's `language` for a page in `locale`; 'auto' for anything else. */
const challengeLanguage = locale => (Object.hasOwn(CHALLENGE_LANGUAGES, locale) ? CHALLENGE_LANGUAGES[locale] : 'auto');

/** Warnings let the file load; everything else rejects it (spec/README.md §7). */
const WARNING_CODES = new Set(['unknownKind', 'readings', 'derivedMarkedOriginal', 'lyricOverlap', 'lyricsUnchecked', 'unknownPlatform', 'unusableVideo', 'language']);
const isWarning = issue => WARNING_CODES.has(issue.code);

module.exports = { issueMessage, issueSentence, issuePlace, placeOf, sentenceKey, isWarning, workerMessage, workerKey, challengeLanguage, DETAIL_CODES, SENTENCE_CODES: Object.keys(SENTENCES), UNUSABLE_DETAILS: Object.keys(UNUSABLE_RULES), PLACE_KINDS: Object.keys(PLACES) };
