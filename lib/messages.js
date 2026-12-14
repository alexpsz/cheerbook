'use strict'; // The default Chinese messages are checked against the translators' source in tests/submission-messages.test.js.
const I = require('./i18n'),
  { MAX_MEMBERS, MAX_EVENTS, NAME_LIMIT, MAX_VIDEOS, isFormatWarning } = require('./cheer');
const LYRIC_TEXT =
  '文字和歌词重合了，分享的文件不能带歌词原文。如果是跟着歌词喊的 Call，在“这一条”勾选“跟唱这一句”；不是的话，换个写法。';
const LYRIC_READINGS =
    '读音和歌词重合了，分享的文件不能带歌词原文。如果是跟着歌词喊的 Call，在“这一条”勾选“跟唱这一句”，读音会一并去掉；不是的话，换个写法。',
  LYRIC_NOTE = '制作说明和歌词重合了，分享的文件不能带歌词原文，请删掉或改写。';
/** Where an issue found the lyrics: in an event's `readings`, in the `note`, or in cheer `text`. */
const overlapPlace = issue =>
  /^events\[\d+\]\.readings/.test(issue.path || '')
    ? 'readings'
    : (issue.path || '').startsWith('credits.note')
      ? 'note'
      : 'text';
const NICONICO_ID_RULE = 'niconico 是 sm、so 或 nm 后接 1 到 12 位数字、首位不是 0（如 sm9）'; // Share the videoRules ID format for videoID and unusableVideo.
const UNUSABLE_RULES = {
  // Pair each unusableVideo detail with its remedy (spec/README.md §7).
  videoID: `编号不对，${NICONICO_ID_RULE}`,
  videoPage: '分 P 只用于 Bilibili，niconico 视频不写分 P',
  videoStart: '歌曲起点超出了范围（视频的 −2 小时到 24 小时之间）',
  videoKind: '视频类型不对，请重新选择',
  duplicateVideo: '同一个视频写了两次，删掉其中一个',
};
const unusable = rule =>
  `这个视频条目不能用：${rule}。已跳过这个视频，时间轴照常打开；改正后重新附带这个视频，或者删掉它。`;
const SENTENCES = {
  tooLarge: '文件太大了，应援文件不能超过 512 KB。',
  notJSON: '这不是有效的应援文件，内容无法读取。',
  duplicateKey: '文件里有重复的项目，无法确定该用哪一个，所以无法读取。',
  malformed: '文件里有内容缺失或格式不对，无法读取。',
  wrongFormat: '这不是映场的应援文件。',
  unsupportedVersion: detail => `这是新版映场制作的文件（第 ${detail} 版），请更新后再打开。`,
  lyricField: '文件里带有歌词内容。应援文件不能包含歌词，所以无法使用。',
  tooDeep: '文件结构太复杂，无法读取。',
  songTitle: '缺少歌名。',
  songArtist: '缺少歌手。',
  songDuration: '歌曲时长不对。',
  isrc: '歌曲的 ISRC 编号格式不对。',
  appleMusicID: '歌曲的 Apple Music 编号格式不对。',
  offset: '整体偏移不能超过前后 10 秒。',
  generator: '制作工具名称太长。',
  language: '内容语言没有写成可识别的语言标签（如 ja、ko、zh-Hans、en），已忽略。',
  tooManyMembers: `成员太多了，最多 ${MAX_MEMBERS} 位。`,
  memberID: '成员的内部编号格式不对。',
  duplicateMember: '有两位成员用了同一个内部编号。',
  memberName: '请填写成员名字（最多 32 个字）。',
  memberColor: '成员颜色不对，请重新选择。',
  tooManyEvents: `应援太多了，最多 ${MAX_EVENTS} 条。`,
  eventTime: '时间不对：开始不能早于 0 秒，且至少要有 0.05 秒长。',
  eventPastSongEnd: '结束时间超出了歌曲长度。',
  unknownMember: '指定的成员已经不在成员列表里，请重新选择。',
  partWithoutMember: '演唱段落需要选一位成员。',
  textRequired: '请填写文字。',
  textForbidden: '演唱段落不能写文字，唱词会从播放时的歌词显示。',
  textTooLong: detail => `文字太长了，最多 ${detail} 个字。`,
  echo: '“跟唱”只能用于 call，而且不能同时写文字。',
  slot: '名字的写法不对：请用 {name} 代表成员名字。',
  slotWithoutMember: '文字里有 {name}，请为这一条选一位成员。',
  mixRef: '引用的 MIX 不对，请重新选择。',
  steps: '逐词时间和文字对不上，请重新分配节拍。',
  eventName: `名称只能用于 MIX 或 call，最多 ${NAME_LIMIT} 个字，不能换行。`,
  authorMissing: '请填写作者名字，可以用昵称。',
  authorName: '作者名字最多 64 个字。',
  licenseRequired: '选了开放许可时，请写明许可名称。',
  url: '链接需要以 http:// 或 https:// 开头，并且是有效的网址。',
  retrievedDate: '日期请写成 2026-10-18 这样的格式。',
  sourceTitle: '来源说明太长了，最多 120 个字。',
  note: '说明太长了，最多 200 个字。',
  tooManyVideos: `对时视频太多了，最多 ${MAX_VIDEOS} 个。`,
  videoID: `视频编号不对：YouTube 是 11 位编号，Bilibili 是 BV 开头的编号，${NICONICO_ID_RULE}。`,
  videoPage: '分 P 只用于 Bilibili，须为 1 到 1000 的整数。',
  videoStart: '歌曲起点超出了范围（视频的 −2 小时到 24 小时之间）。',
  videoKind: '视频类型不对，请重新选择。',
  duplicateVideo: '同一个视频写了两次。',
  unknownKind: detail => `有一种这个版本不认识的应援（${detail}），已跳过。`,
  derivedMarkedOriginal: '这份谱列出了转载来源。请为转载版本填写授权情况，自己打轴时可将参考资料填入参考链接。',
  lyricOverlap: (_, issue) => ({ text: LYRIC_TEXT, readings: LYRIC_READINGS, note: LYRIC_NOTE })[overlapPlace(issue)], // Name the affected field.
  lyricsUnchecked: '未能核对歌词，确认文件里没有歌词原文后再分享。',
  readings: '读音和文字对不上，已忽略这一条的读音，会按文字重新生成。',
  unknownPlatform: detail => `有一个这个版本不认识的视频平台（${detail}），已跳过这个视频。`,
  unusableVideo: detail =>
    unusable(Object.hasOwn(UNUSABLE_RULES, detail) ? UNUSABLE_RULES[detail] : `不合格式（${detail}）`),
};
const PLACES = {
  // Index fields by row. For authors only URLs need a separate location.
  event: ['events', '条应援'],
  member: ['members', '位成员'],
  source: ['credits.sources', '个来源'],
  reference: ['credits.references', '个参考资料'],
  video: ['videos', '个对时视频'],
  authorURL: ['credits.authors', '位作者的链接'],
};
const placeKinds = new Map(Object.entries(PLACES).map(([kind, [path]]) => [path, kind]));
function placeOf(issue) {
  const match = /^([a-z.]+)\[(\d+)\]/.exec(issue.path),
    kind = match && placeKinds.get(match[1]);
  return !kind || (kind === 'authorURL' && issue.code !== 'url') ? null : { kind, n: Number(match[2]) + 1 };
}
/** The catalog key of an issue's sentence in other languages. */ function sentenceKey(issue) {
  if (issue.code === 'unusableVideo')
    return 'messages.issue.unusableVideo' + (Object.hasOwn(UNUSABLE_RULES, issue.detail) ? '.' + issue.detail : '');
  return issue.code !== 'lyricOverlap'
    ? 'messages.issue.' + issue.code
    : 'messages.issue.lyricOverlap.' + overlapPlace(issue);
}
function word(locale, catalog, key, params) {
  if (typeof locale !== 'string' || locale === I.SOURCE_LOCALE || !I.isObject(catalog)) return null;
  return Object.hasOwn(catalog, key) && I.entryText(catalog[key]) ? I.format(catalog, key, params, { locale }) : null;
}
/** The place in words for the parts a listener edits row by row, or null where the sentence says it. */
const issuePlace = (issue, locale, catalog) => placeLabel(placeOf(issue), locale, catalog);
function placeLabel(place, locale, catalog) {
  if (!place) return null;
  const { kind, n } = place;
  return word(locale, catalog, 'messages.place.' + kind, { n }) || `第 ${n} ${PLACES[kind][1]}`;
}
/** The sentence alone, without the place (the editor's issue list shows the place on its own line). */
function issueSentence(issue, locale = I.SOURCE_LOCALE, catalog = null) {
  const text = word(locale, catalog, sentenceKey(issue), { detail: issue.detail ?? '' });
  if (text !== null) return text;
  if (!Object.hasOwn(SENTENCES, issue.code)) return `问题：${issue.code}`;
  const sentence = SENTENCES[issue.code];
  return typeof sentence === 'function' ? sentence(issue.detail, issue) : sentence;
}
/** Unknown codes print as written. Array.map's extra arguments still select Chinese. */
function issueMessage(issue, locale = I.SOURCE_LOCALE, catalog = null) {
  const sentence = issueSentence(issue, locale, catalog),
    place = issuePlace(issue, locale, catalog);
  return !place
    ? sentence
    : word(locale, catalog, 'messages.place.join', { place, sentence }) || `${place}：${sentence}`;
}
// Older pages display the service's Chinese error. New pages translate its code.
/** A reply's params kept to plain words and numbers, the only values a message may show. */ function replyParams(
  params
) {
  if (!I.isObject(params)) return {};
  return Object.fromEntries(
    Object.entries(params).filter(
      ([, value]) => typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
    )
  );
}
/** The catalog key for a refusal's code: messages.worker.<code>, or .<code>.<variant> when params name one. Null for a code that is not a plain word. */
function workerKey(code, params = {}) {
  if (typeof code !== 'string' || !/^[a-z][A-Za-z0-9]*$/.test(code)) return null;
  const variant = replyParams(params).variant;
  return (
    'messages.worker.' +
    code +
    (typeof variant === 'string' && /^[a-z][A-Za-z0-9]*$/.test(variant) ? '.' + variant : '')
  );
}
const SENTENCE_CODES = Object.keys(SENTENCES); // These messages require a detail such as a version, length, kind or platform.
const DETAIL_CODES = Object.freeze(
  SENTENCE_CODES.filter(code => typeof SENTENCES[code] === 'function' && code !== 'lyricOverlap')
);
const plainIssue = issue =>
  issue !== null &&
  typeof issue === 'object' &&
  typeof issue.code === 'string' &&
  Object.hasOwn(SENTENCES, issue.code) &&
  (issue.path === undefined || typeof issue.path === 'string') &&
  (issue.detail === undefined || typeof issue.detail === 'string' || typeof issue.detail === 'number') &&
  (issue.detail !== undefined || !DETAIL_CODES.includes(issue.code));
/** Prefer a localized issue or worker message. Use the original error if a key or parameter is missing. */
function workerMessage(reply, locale = I.SOURCE_LOCALE, catalog = null) {
  if (reply === null || typeof reply !== 'object') return null;
  const error = typeof reply.error === 'string' && reply.error.trim() ? reply.error : null;
  if (reply.code === 'issue' && plainIssue(reply.issue)) {
    const { code, path = '', detail } = reply.issue;
    return issueMessage(detail === undefined ? { code, path } : { code, path, detail }, locale, catalog);
  }
  const params = replyParams(reply.params),
    key = workerKey(reply.code, params);
  if (key === null || catalog === null || typeof catalog !== 'object' || !Object.hasOwn(catalog, key)) return error;
  const text = I.entryText(catalog[key]);
  if (typeof text !== 'string' || !text || !I.placeholders(text).every(name => Object.hasOwn(params, name)))
    return error;
  return I.format(catalog, key, params, { locale });
}
const CHALLENGE_LANGUAGES = Object.freeze({ 'zh-Hans': 'zh-cn', ja: 'ja', en: 'en', ko: 'ko' }); // Use page language, with region for Chinese.
/** Turnstile's `language` for a page in `locale`; 'auto' for anything else. */
const challengeLanguage = locale => (Object.hasOwn(CHALLENGE_LANGUAGES, locale) ? CHALLENGE_LANGUAGES[locale] : 'auto');
/** A share preview can also warn about lyrics, which the file reader never receives. */
const isWarning = issue => isFormatWarning(issue) || issue.code === 'lyricOverlap' || issue.code === 'lyricsUnchecked';
module.exports = {
  issueMessage,
  issueSentence,
  issuePlace,
  placeOf,
  placeLabel,
  sentenceKey,
  isWarning,
  workerMessage,
  workerKey,
  challengeLanguage,
  DETAIL_CODES,
  SENTENCE_CODES,
  UNUSABLE_DETAILS: Object.keys(UNUSABLE_RULES),
  PLACE_KINDS: Object.keys(PLACES),
};
