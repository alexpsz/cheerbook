'use strict'; // The editor and repository checks read version 1 according to spec/README.md §6.
const FORMAT = 'liveglow-cheer',
  VERSION = 1,
  MAX_BYTES = 512 * 1024,
  MAX_MEMBERS = 64,
  MAX_EVENTS = 2000,
  MAX_DEPTH = 8;
const MAX_WORDS = 64,
  MIN_EVENT_LENGTH = 0.05,
  NAME_LIMIT = 32,
  READING_LIMIT = 120;
const roundSeconds = seconds => Math.round(seconds * 1000) / 1000;
const isChant = kind => kind === 'mix' || kind === 'call';
const KINDS = ['mix', 'call', 'part', 'note'],
  TEXT_LIMIT = { mix: 120, call: 60, note: 60, part: 0 };
const PERMISSIONS = ['original', 'open-license', 'consented', 'public-only', 'official', 'unknown'],
  SOURCE_KINDS = ['self', 'call-sheet', 'video', 'official', 'other'];
const LYRIC_KEYS = new Set(['lyrics', 'lyric', 'lrc', 'yrc', 'krc', 'qrc', 'tlyric', 'lines', 'words']);
const WARNINGS = new Set([
  'unknownKind',
  'readings',
  'derivedMarkedOriginal',
  'unknownPlatform',
  'unusableVideo',
  'language',
]);
const isFormatWarning = issue => WARNINGS.has(issue.code);
function videoRules() {
  // §3.6. The homepage also uses this function without the reader.
  const MAX_VIDEOS = 4,
    VIDEO_PAGES = 1000,
    VIDEO_KINDS = Object.freeze(['mv', 'audio', 'performance', 'live', 'other']);
  const VIDEO_START = Object.freeze({ min: -7200, max: 86400 });
  const ids = {
    youtube: /^[A-Za-z0-9_-]{11}$/,
    bilibili: /^BV[0-9A-Za-z]{10}$/,
    niconico: /^(?:sm|so|nm)[1-9][0-9]{0,11}$/,
  };
  const VIDEO_PLATFORMS = Object.freeze(Object.keys(ids));
  const validID = (platform, id) =>
    typeof id === 'string' && VIDEO_PLATFORMS.includes(platform) && ids[platform].test(id);
  const validPage = page => Number.isInteger(page) && page >= 1 && page <= VIDEO_PAGES;
  const validFileStart = start => Number.isFinite(start) && start >= VIDEO_START.min && start <= VIDEO_START.max;
  const videoKey = video =>
    video.platform === 'bilibili' ? `bilibili:${video.id}:${video.page ?? 1}` : `${video.platform}:${video.id}`;
  return {
    YOUTUBE_ID: new RegExp(ids.youtube),
    MAX_VIDEOS,
    VIDEO_PLATFORMS,
    VIDEO_KINDS,
    VIDEO_START,
    VIDEO_PAGES,
    validID,
    validPage,
    validFileStart,
    videoKey,
  };
}
const {
  MAX_VIDEOS,
  VIDEO_PLATFORMS,
  VIDEO_KINDS,
  VIDEO_START,
  VIDEO_PAGES,
  validID,
  validPage,
  validFileStart,
  videoKey,
} = videoRules();
const ADDED_PLATFORMS = ['niconico']; // Older readers skipped these platforms. Keep opening the file and warn on unusable entries (§3.6, §11).
const LANGUAGE_LIMIT = 64; // §3.1.1 accepts BCP 47 language and private-use forms, excluding irregular grandfathered tags.
const LANGUAGE_TAG =
  /^(?:(?:[A-Za-z]{2,3}(?:-[A-Za-z]{3}){0,3}|[A-Za-z]{4,8})(?:-[A-Za-z]{4})?(?:-(?:[A-Za-z]{2}|[0-9]{3}))?(?:-(?:[A-Za-z0-9]{5,8}|[0-9][A-Za-z0-9]{3}))*(?:-[0-9A-WYZa-wyz](?:-[A-Za-z0-9]{2,8})+)*(?:-[Xx](?:-[A-Za-z0-9]{1,8})+)?|[Xx](?:-[A-Za-z0-9]{1,8})+)$/;
// §2 adds U+200B and U+FEFF to Unicode White_Space. JavaScript trim() uses a different set.
const BLANK = new Set([
  0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0x200b, 0xfeff,
]);
for (let c = 0x2000; c <= 0x200a; c++) BLANK.add(c);
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
/** Code points, as every length limit counts them (§14 rule 1). */ function length(text) {
  if (typeof text === 'string' && !/[\uD800-\uDBFF]/.test(text)) return text.length;
  let count = 0;
  for (const _ of text) count++;
  return count;
}
/** All §2 blanks fit in one UTF-16 code unit. Lyrics can trim one edge and keep word spacing at the other. */
function trimmed(text, edge = 'both') {
  const points =
    typeof text !== 'string'
      ? [...text]
      : edge === 'start'
        ? text.trimStart()
        : edge === 'end'
          ? text.trimEnd()
          : text.trim();
  let start = 0,
    end = points.length;
  if (edge !== 'end') while (start < end && BLANK.has(points[start].codePointAt(0))) start++;
  if (edge !== 'start') while (end > start && BLANK.has(points[end - 1].codePointAt(0))) end--;
  return typeof points === 'string' ? points.slice(start, end) : points.slice(start, end).join('');
}
const isBlank = text => trimmed(text) === '',
  hasNewline = text => (typeof text === 'string' ? LINE_BREAK.test(text) : splitLines(text).length > 1);
function splitLines(text) {
  if (typeof text === 'string') return text.split(LINE_BREAK);
  const lines = ['']; // An iterable supplies one token at a time. Its leading code point determines the break.
  let afterCR = false;
  for (const token of text) {
    const first = token.slice(0, 1);
    if (!LINE_BREAK.test(first)) lines[lines.length - 1] += token;
    else if (!(afterCR && first === '\n')) lines.push('');
    afterCR = first === '\r';
  }
  return lines;
}
/** What stands between the names when a `{name}` slot is filled with several members (§5.1). */ const NAME_JOIN = '・';
/** Whether a value is a member's colour as the format writes it, `#RRGGBB` (§4). */ const isMemberColor = value =>
  /^#[0-9A-Fa-f]{6}$/.test(value);
const isPlainObject = value => typeof value === 'object' && value !== null && !Array.isArray(value);
/** §3.2: hyphens and white space removed, ASCII letters uppercased; anything else stays. */ function normalizedISRC(
  text
) {
  if (typeof text === 'string' && /^[a-zA-Z0-9-]+$/.test(text)) return text.replaceAll('-', '').toUpperCase();
  let out = '';
  for (const c of text) {
    const code = c.codePointAt(0);
    if (code >= 0x61 && code <= 0x7a) out += String.fromCodePoint(code - 32);
    else if (c !== '-' && !BLANK.has(code)) out += c;
  }
  return out;
}
/** Reject repeated variants and extension singletons before private use, ignoring case. */ function isLanguageTag(
  text
) {
  if (typeof text !== 'string' || text.length > LANGUAGE_LIMIT || !LANGUAGE_TAG.test(text)) return false;
  const subtags = text.toLowerCase().split('-');
  if (subtags[0] === 'x') return true;
  const seen = new Set(); // Singletons and variants cannot collide because their lengths are disjoint.
  let extensions = false;
  for (const part of subtags.slice(1)) {
    if (part === 'x') break;
    if (part.length === 1) extensions = true;
    else if (extensions || (part.length < 5 && !/^[0-9][a-z0-9]{3}$/.test(part))) continue;
    if (seen.has(part)) return false;
    seen.add(part);
  }
  return true;
}
/** RFC 5646 §2.1.1 casing applies to script and region only before the first singleton. */ function normalizedLanguage(
  tag
) {
  let singleton = false;
  return tag
    .toLowerCase()
    .split('-')
    .map((subtag, i) => {
      if (subtag.length === 1) singleton = true;
      if (i === 0 || singleton) return subtag;
      if (/^[a-z]{2}$/.test(subtag)) return subtag.toUpperCase();
      return /^[a-z]{4}$/.test(subtag) ? subtag[0].toUpperCase() + subtag.slice(1) : subtag;
    })
    .join('-');
}
/** §3.5 and §14 rule 4: http:// or https:// in any case, and the WHATWG parser accepts it. */ function isWebURL(text) {
  const head = typeof text === 'string' ? text : [...text].slice(0, 8).join('');
  if (!/^https?:\/\//i.test(head)) return false;
  try {
    new URL(text);
    return true;
  } catch {
    return false;
  }
}
/** Julian dates run through 1582-10-04, followed by Gregorian 1582-10-15. */ function isDay(text) {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(text);
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  if (year === 1582 && month === 10 && day >= 5 && day <= 14) return false;
  const leap = year % 4 === 0 && (year < 1582 || year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}
/** §5.1: the text as literal and name tokens, or null when a brace is not one of the forms. */ function parseSlots(
  text
) {
  if (typeof text === 'string' && !text.includes('{') && !text.includes('}')) return text ? [{ literal: text }] : [];
  const points = typeof text === 'string' ? text : [...text],
    tokens = [];
  let literal = '';
  for (let i = 0; i < points.length;) {
    const c = points[i],
      next = points[i + 1];
    if (c !== '{' && c !== '}') {
      literal += c;
      i++;
      continue;
    }
    if (c === next) {
      literal += c;
      i += 2;
      continue;
    }
    if (c === '}') return null;
    const close = points.indexOf('}', i + 1);
    if (close < 0) return null;
    const slot = points.slice(i + 1, close),
      body = typeof slot === 'string' ? slot : slot.join('');
    let token;
    if (body === 'name') token = { name: null };
    else if (body.startsWith('name:') && body.length > 5 && !body.includes('{')) token = { name: body.slice(5) };
    else return null;
    if (literal) {
      tokens.push({ literal });
      literal = '';
    }
    tokens.push(token);
    i = close + 1;
  }
  if (literal) tokens.push({ literal });
  return tokens;
}
/** §5.2: a chant split after each "！" or "!", closing brackets kept with the word before. */ const words = text =>
  splitWords(text);
const wordCount = text => scanWords(text);
function splitWords(text, spaces) {
  const out = [];
  scanWords(text, out, spaces);
  return out;
}
function scanWords(text, out, spaces) {
  let count = 0;
  function take(source, punctuated) {
    let word = trimmed(source);
    const closing = count && /^[）)]+/.exec(word)?.[0];
    if (closing && (punctuated || closing === word)) {
      if (out) out[count - 1] += closing;
      source = word = word.slice(closing.length); // After moving brackets, only space after the final bracket separates the next word.
    }
    if (word) {
      spaces?.push(count > 0 && isBlank(source[0]));
      out?.push(word);
      count++;
    }
  }
  if (typeof text === 'string') {
    const mark = /[!！]/g;
    let from = 0;
    while (mark.test(text)) {
      // A mark always survives trimming and bracket attachment. Only the tail can disappear.
      if (out) take(text.slice(from, mark.lastIndex), true);
      else count++;
      from = mark.lastIndex;
    }
    if (from < text.length) take(text.slice(from), false);
  } else {
    let current = '';
    for (const piece of text) {
      current += piece;
      if (piece === '！' || piece === '!') {
        take(current, true);
        current = '';
      }
    }
    if (current) take(current, false);
  }
  return count;
}
/** §5.4: readings fit when every list given has one short, single-line entry per word. */
function readingsFit(readings, event) {
  return matchingReadings(readings, event, wordCount);
}
function matchingReadings(readings, event, countWords) {
  if (!isChant(event.kind) || event.echo === true || event.text === undefined) return false;
  const count = countWords(event.text);
  if (count === 0 || (readings.kana === undefined && readings.romaji === undefined)) return false;
  return [readings.kana, readings.romaji]
    .filter(list => list !== undefined)
    .every(list => list.length === count && list.every(entry => length(entry) <= READING_LIMIT && !hasNewline(entry)));
}
const issue = (code, path, detail) => (detail === undefined ? { code, path } : { code, path, detail });
function scanText(input) {
  // After syntax, check duplicate keys, unpaired escapes and overflow (§6). Build full paths only for errors.
  const text = String(input),
    stack = [],
    currentPath = () => stack.reduce((prefix, row) => join(prefix, row.key), '');
  let duplicate = null;
  const plain = /-?\d+(?:\.\d+)?(?=\s|[,\]}]|$)/y,
    numbers = /[-\d][\d.eE+-]*/y,
    strings = /"(?:[^"\\]|\\.)*"/y;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) <= 32) continue;
    const c = text[i],
      top = stack[stack.length - 1];
    if (c === '{') stack.push({ key: null, keys: new Set() });
    else if (c === '[') stack.push({ key: 0, keys: null });
    else if (c === '}' || c === ']') stack.pop();
    else if (c === ',') top.key = top.keys ? null : top.key + 1;
    else if (c === '"') {
      const quote = text.indexOf('"', i + 1);
      if (quote < 0) continue;
      let value = text.slice(i + 1, quote);
      if (value.includes('\\')) {
        strings.lastIndex = i;
        const literal = strings.exec(text)?.[0];
        if (!literal) continue;
        value = JSON.parse(literal);
        i = strings.lastIndex - 1;
      } else i = quote;
      if (!value.isWellFormed()) return { notJSON: true };
      if (!duplicate && top?.key === null) {
        top.key = value;
        if (top.keys.has(value)) duplicate = { key: value, path: currentPath() };
        else top.keys.add(value);
      }
    } else if (c === '-' || (c >= '0' && c <= '9')) {
      plain.lastIndex = i; // A decimal without an exponent cannot overflow with fewer than 309 digits.
      if (plain.test(text) && plain.lastIndex - i <= 308) {
        i = plain.lastIndex - 1;
        continue;
      }
      numbers.lastIndex = i;
      const token = numbers.exec(text)[0];
      i = numbers.lastIndex - 1;
      if (!Number.isFinite(Number(token))) return { notJSON: true };
    }
  }
  return { notJSON: false, duplicate };
}
const hasBOM = bytes => bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
function readJSON(bytes, { objectOnly = false, maxBOM = 0 } = {}) {
  // Callers set BOM policy. MIX separates bad bytes from unrepresentable JSON.
  let text, value;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    for (let i = 0; i < maxBOM && text.startsWith('\uFEFF'); i++) text = text.slice(1);
    value = JSON.parse(text);
  } catch {
    return { unreadable: true };
  }
  return objectOnly && !isPlainObject(value) ? { notJSON: true } : { value, ...scanText(text) };
}
/** Field order determines which missing, null or mistyped field gets reported (§6 step 7). */ class Malformed extends Error {
  constructor(path) {
    super('malformed at ' + path);
    this.path = path;
  }
}
const join = (path, key) => (typeof key === 'number' ? `${path}[${key}]` : path ? path + '.' + key : key);
const fail = path => {
  throw new Malformed(path);
};
const string = (value, path) => (typeof value === 'string' ? value : fail(path)),
  number = (value, path) => (typeof value === 'number' ? value : fail(path));
const boolean = (value, path) => (typeof value === 'boolean' ? value : fail(path));
const oneOf = values => (value, path) => (typeof value === 'string' && values.includes(value) ? value : fail(path));
const list = decode => (value, path) =>
  Array.isArray(value) ? value.map((item, i) => decode(item, join(path, i))) : fail(path);
// One field table drives strict reads and draft saves. Only reading checks required fields and types.
const opt = (read, write) => ({ read, write, optional: true }),
  req = (read, write) => ({ read, write, optional: false });
function object(fields) {
  const plan = Object.entries(fields).map(([key, rule]) => ({
    key,
    ...(typeof rule === 'function' ? req(rule) : rule),
  }));
  const decode = (value, path) => {
    if (!isPlainObject(value)) fail(path);
    const out = {};
    for (const { key, read, optional } of plan) {
      if (Object.hasOwn(value, key) && value[key] !== null) out[key] = read(value[key], join(path, key));
      else if (!optional) fail(join(path, key));
    }
    return out;
  };
  decode.forFile = (value, options) => {
    const out = {};
    for (const { key, write } of plan) {
      const field = write ? write(value, options) : value[key];
      if (field !== null && field !== undefined) out[key] = field;
    }
    return out;
  };
  return decode;
}
const text = opt(string),
  strings = opt(list(string)),
  flag = opt(boolean);
const author = object({ name: string, url: text }),
  source = object({ kind: oneOf(SOURCE_KINDS), title: text, url: text, retrieved: text });
const song = object({ title: string, artist: string, duration: number, album: text, isrc: text, appleMusicID: text });
const member = object({ id: string, name: string, color: string }),
  readings = object({ kana: strings, romaji: strings });
const event = object({
  start: number,
  end: number,
  kind: string,
  text,
  members: strings,
  echo: flag,
  mixRef: text,
  steps: opt(list(number)),
  readings: opt(readings, event =>
    event.readings && typeof event.readings === 'object' ? readings.forFile(event.readings) : undefined
  ),
  tapped: flag,
  name: text,
});
const credit = object({
  authors: req(list(author), credits => (credits.authors || []).map(author.forFile)),
  sources: opt(list(source), credits => (credits.sources || []).map(source.forFile)),
  references: opt(list(source), credits =>
    credits.references?.length ? credits.references.map(source.forFile) : undefined
  ),
  permission: oneOf(PERMISSIONS),
  license: text,
  note: text,
});
const video = object({ platform: string, id: string, page: opt(number), start: opt(number), kind: text });
const chartFields = {
  song: req(song, chart => song.forFile(chart.song || {})),
  offset: opt(number, chart => chart.offset ?? 0),
  members: opt(list(member), chart => (chart.members || []).map(member.forFile)),
  events: req(list(event), (chart, { sorted }) =>
    (sorted ? sortedEvents(chart.events || []) : chart.events || []).map(event.forFile)
  ),
  credits: req(credit, (chart, { credits }) => credit.forFile(credits)),
  generator: text,
  language: opt(value => value), // §3.1.1 keeps unrecognised tags for a warning (step 8).
  submittedBy: opt(author, chart => (chart.submittedBy ? author.forFile(chart.submittedBy) : undefined)),
  videos: opt(list(video), chart =>
    Array.isArray(chart.videos) && chart.videos.length ? chart.videos.map(video.forFile) : undefined
  ),
};
const decodeChart = object(chartFields),
  TOP_LEVEL_KEYS = new Set(['format', 'version', ...Object.keys(chartFields)]);
/** The file projection used by the editor for local saves, validation in entry order and sorted exports. */
function chartForFile(chart, sorted, keepUnknown = false) {
  const fields = decodeChart.forFile(chart, { credits: chart.credits || {}, sorted });
  return withUnknownFields({ format: FORMAT, version: VERSION, ...fields }, keepUnknown && chart.unknownFields);
}
/** File numbers use exponents below 1e-4 or above 2^53. Preserve negative zero. */ function fileNumber(value, path) {
  if (!Number.isFinite(value)) throw new TypeError(`serialize: ${path || 'value'} is not a finite number`);
  if (value === 0) return Object.is(value, -0) ? '-0' : '0';
  const magnitude = Math.abs(value);
  if (magnitude >= 1e-4 && magnitude <= 2 ** 53) return String(value);
  const [mantissa, exponent] = value.toExponential().split('e');
  return mantissa + 'e' + (exponent[0] === '-' ? '-' : '+') + exponent.replace(/^[+-]/, '').padStart(2, '0');
}
/** The file layout sorts keys and leaves a blank line even in empty containers. */ function write(
  value,
  indent,
  path
) {
  if (value === null) return 'null';
  if (typeof value === 'number') return fileNumber(value, path);
  if (typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value !== 'object') throw new TypeError(`serialize: ${path || 'value'} cannot be written`);
  const inner = indent + '  ',
    array = Array.isArray(value),
    lines = array
      ? value.map((item, i) => inner + write(item, inner, join(path, i)))
      : Object.keys(value)
          .sort()
          .map(key => inner + JSON.stringify(key) + ' : ' + write(value[key], inner, join(path, key)));
  return (array ? '[' : '{') + '\n' + lines.join(',\n') + '\n' + indent + (array ? ']' : '}');
}
const writeChart = (chart, sorted, keepUnknown = false) => write(chartForFile(chart, sorted, keepUnknown), '', '');
/** Preserve video order. Report only the first warning per skipped new-platform entry at its original index. */
function validateVideos(videos, warnings) {
  const issues = [],
    kept = [];
  if (videos.length > MAX_VIDEOS) issues.push(issue('tooManyVideos', 'videos'));
  const seen = new Set();
  videos.forEach((video, i) => {
    const path = `videos[${i}]`;
    if (!VIDEO_PLATFORMS.includes(video.platform))
      return warnings.push(issue('unknownPlatform', path + '.platform', video.platform));
    const own = [],
      key = validID(video.platform, video.id) ? videoKey(video) : null;
    if (key === null) own.push(issue('videoID', path + '.id'));
    if (video.page !== undefined && (video.platform !== 'bilibili' || !validPage(video.page)))
      own.push(issue('videoPage', path + '.page'));
    if (video.start !== undefined && !validFileStart(video.start)) own.push(issue('videoStart', path + '.start'));
    if (video.kind !== undefined && !VIDEO_KINDS.includes(video.kind)) own.push(issue('videoKind', path + '.kind'));
    if (key !== null && seen.has(key)) own.push(issue('duplicateVideo', path));
    if (ADDED_PLATFORMS.includes(video.platform) && own.length)
      return issues.push(issue('unusableVideo', path, own[0].code));
    kept.push(video);
    issues.push(...own);
    if (key !== null) seen.add(key);
  });
  return { issues, kept };
}
/** §3–§5: validate known events, reporting issues at their original file positions. */ function validate(
  chart,
  sharing,
  positions
) {
  const issues = [],
    check = (ok, code, path, detail) => {
      if (!ok) issues.push(issue(code, path, detail));
    };
  const { song, credits } = chart;
  // A code point takes one or two code units. Only the range in between needs counting.
  const named = (text, max) => text.length <= 2 * max && !isBlank(text) && (text.length <= max || length(text) <= max);
  check(named(song.title, 200), 'songTitle', 'song.title');
  check(named(song.artist, 200), 'songArtist', 'song.artist');
  check(song.duration > 0 && song.duration <= 7200, 'songDuration', 'song.duration');
  if (song.isrc !== undefined) check(/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(song.isrc), 'isrc', 'song.isrc');
  if (song.appleMusicID !== undefined)
    check(/^[0-9]{1,20}$/.test(song.appleMusicID), 'appleMusicID', 'song.appleMusicID');
  check(Math.abs(chart.offset) <= 10, 'offset', 'offset');
  if (chart.generator !== undefined) check(length(chart.generator) <= 64, 'generator', 'generator');

  check(chart.members.length <= MAX_MEMBERS, 'tooManyMembers', 'members');
  const ids = new Set();
  chart.members.forEach((member, i) => {
    const path = `members[${i}]`;
    check(/^[A-Za-z0-9_-]{1,32}$/.test(member.id), 'memberID', path + '.id');
    check(!ids.has(member.id), 'duplicateMember', path + '.id');
    ids.add(member.id);
    check(named(member.name, 32), 'memberName', path + '.name');
    check(isMemberColor(member.color), 'memberColor', path + '.color');
  });
  check(chart.events.length <= MAX_EVENTS, 'tooManyEvents', 'events');
  const songEnd = song.duration + 5,
    countWords = memo(wordCount);
  chart.events.forEach((event, i) => {
    const path = `events[${positions[i]}]`,
      members = event.members || [],
      { kind, text } = event;
    check(event.start >= 0 && event.end - event.start >= MIN_EVENT_LENGTH - 1e-9, 'eventTime', path);
    check(!(event.end > songEnd), 'eventPastSongEnd', path + '.end');
    for (const id of members) if (!ids.has(id)) issues.push(issue('unknownMember', path + '.members', id));
    if (kind === 'part') check(members.length > 0, 'partWithoutMember', path + '.members');
    if (event.echo === true) check(kind === 'call' && text === undefined, 'echo', path + '.echo');
    else if (kind === 'part') check(text === undefined, 'textForbidden', path + '.text');
    else if (text === undefined) issues.push(issue('textRequired', path + '.text'));
    else {
      check(!isBlank(text), 'textRequired', path + '.text');
      check(length(text) <= TEXT_LIMIT[kind], 'textTooLong', path + '.text', TEXT_LIMIT[kind]);
      const tokens = parseSlots(text);
      if (tokens === null) issues.push(issue('slot', path + '.text'));
      else
        for (const token of tokens) {
          if (token.name === null) check(members.length > 0, 'slotWithoutMember', path + '.text');
          else if (token.name !== undefined) check(ids.has(token.name), 'unknownMember', path + '.text', token.name);
        }
    }
    if (event.mixRef !== undefined)
      check(kind === 'mix' && /^[a-z0-9][a-z0-9:._-]{0,63}$/.test(event.mixRef), 'mixRef', path + '.mixRef');
    if (event.steps !== undefined) {
      const { steps } = event,
        duration = event.end - event.start;
      check(
        isChant(kind) &&
          steps.length > 0 &&
          steps.length <= MAX_WORDS &&
          steps.length === countWords(text ?? '') &&
          steps.every((step, j) => step >= 0 && step < duration && (!j || steps[j - 1] < step)),
        'steps',
        path + '.steps'
      );
    }
    if (event.readings !== undefined && !matchingReadings(event.readings, event, countWords)) {
      issues.push(issue('readings', path + '.readings'));
      delete event.readings;
    }
    if (event.name !== undefined)
      check(isChant(kind) && named(event.name, NAME_LIMIT) && !hasNewline(event.name), 'eventName', path + '.name');
  });

  if (sharing) check(credits.authors.length > 0, 'authorMissing', 'credits.authors');
  function validateAuthor(author, path) {
    check(named(author.name, 64), 'authorName', path + '.name');
    if (author.url !== undefined) check(isWebURL(author.url), 'url', path + '.url');
  }
  credits.authors.forEach((author, i) => validateAuthor(author, `credits.authors[${i}]`));
  if (chart.submittedBy) validateAuthor(chart.submittedBy, 'submittedBy');
  for (const field of ['sources', 'references'])
    (credits[field] || []).forEach((source, i) => {
      const path = `credits.${field}[${i}]`;
      if (source.title !== undefined) check(length(source.title) <= 120, 'sourceTitle', path + '.title');
      if (source.url !== undefined) check(isWebURL(source.url), 'url', path + '.url');
      if (source.retrieved !== undefined) check(isDay(source.retrieved), 'retrievedDate', path + '.retrieved');
    });
  if (credits.permission === 'open-license')
    check(!isBlank(credits.license || ''), 'licenseRequired', 'credits.license');
  if (credits.note !== undefined) check(length(credits.note) <= 200, 'note', 'credits.note');
  if (credits.permission === 'original' && derivedFromOthers(credits))
    issues.push(issue('derivedMarkedOriginal', 'credits.permission'));
  return issues;
}
/** Material from a call sheet, a video or an official guide is someone else's work. */
const derivedFromOthers = credits => (credits.sources || []).some(source => source.kind !== 'self');
/** §9: who may receive the file, 'shareable' or 'localOnly'. */ function sharingOf(credits) {
  const { permission } = credits,
    shareable =
      permission === 'original'
        ? !derivedFromOthers(credits)
        : permission === 'open-license' || permission === 'consented';
  return shareable ? 'shareable' : 'localOnly';
}
/** Shared files require an author. Parse bytes under §6, optionally retaining the input values before normalization. */
function parse(bytes, { sharedFile = true, includeSource = false } = {}) {
  const reject = errors => ({ valid: false, errors });
  if (bytes.length > MAX_BYTES) return reject([issue('tooLarge', '')]); // Step 1 checks size before BOM.
  const {
    value: root,
    unreadable,
    notJSON,
    duplicate,
  } = readJSON(bytes, { objectOnly: true, maxBOM: hasBOM(bytes) ? 1 : 0 });
  if (unreadable || notJSON) return reject([issue('notJSON', '')]);
  if (duplicate) return reject([issue('duplicateKey', duplicate.path, duplicate.key)]);
  if (root.format !== FORMAT) return reject([issue('wrongFormat', 'format')]); // Steps 4–5 let newer files request an update first.
  if (typeof root.version !== 'number' || !Number.isInteger(root.version))
    return reject([issue('malformed', 'version')]);
  if (root.version !== VERSION) return reject([issue('unsupportedVersion', 'version', root.version)]);
  const structure = checkChartStructure(root);
  if (structure.errors) return reject(structure.errors);
  const raw = structure.chart;
  const warnings = [],
    events = [],
    positions = []; // Step 8 warns and skips unknown kinds without renumbering.
  raw.events.forEach((event, index) => {
    if (!KINDS.includes(event.kind)) {
      warnings.push(issue('unknownKind', `events[${index}].kind`, event.kind));
      return;
    }
    positions.push(index);
    if (event.tapped !== true) delete event.tapped;
    events.push(event);
  });
  const song = { ...raw.song };
  if (song.isrc !== undefined) song.isrc = normalizedISRC(song.isrc);
  const credits = { ...raw.credits, sources: raw.credits.sources || [] },
    chart = { song, offset: raw.offset ?? 0, members: raw.members || [], events, credits };
  if (raw.generator !== undefined) chart.generator = raw.generator;
  const unknown = Object.keys(root)
    .filter(key => !TOP_LEVEL_KEYS.has(key))
    .map(key => [key, root[key]]); // Preserve unknown language tags (§14 rule 7).
  if (raw.language !== undefined) {
    if (isLanguageTag(raw.language)) chart.language = normalizedLanguage(raw.language);
    else {
      warnings.push(issue('language', 'language'));
      unknown.push(['language', raw.language]);
    }
  }
  if (unknown.length) chart.unknownFields = Object.fromEntries(unknown);
  if (raw.submittedBy) chart.submittedBy = raw.submittedBy;
  const videoCheck = validateVideos(raw.videos || [], warnings); // Step 8 (§3.6) warns and skips unknown platforms without renumbering.
  if (videoCheck.kept.length) chart.videos = videoCheck.kept;
  const issues = validate(chart, sharedFile, positions); // Step 9 reports all remaining issues by file position (§14 rule 6).
  if (raw.events.length > MAX_EVENTS && events.length <= MAX_EVENTS) issues.push(issue('tooManyEvents', 'events'));
  issues.push(...videoCheck.issues);
  const errors = issues.filter(found => !isFormatWarning(found));
  if (errors.length) return reject(errors);
  events.sort(byTime); // Step 10: the decoder owns a dense list. Sort only after reporting original positions.
  return {
    valid: true,
    warnings: warnings.concat(issues),
    sharing: sharingOf(credits),
    chart,
    ...(includeSource ? { source: root } : {}),
  };
}
const byTime = (a, b) => a.start - b.start || a.end - b.end;
/** Read every slot once, including an explicit undefined. Sort is stable at ties (§3.4). */
const sortedEvents = events =>
  events
    .map(event => ({ event }))
    .sort((a, b) => byTime(a.event, b.event))
    .map(row => row.event);
/** Remember hits and misses for one lookup table. Only use long-lived caches for immutable inputs. */
const memo =
  (make, seen = new Map()) =>
  key => {
    if (!seen.has(key)) seen.set(key, make(key));
    return seen.get(key);
  };
/** Frozen rows can inherit fields later. Cache only own data properties and fixed array slots. */ function rowView(
  keys,
  build
) {
  const cache = new WeakMap(),
    verified = new WeakSet();
  function stable(row) {
    if (verified.has(row)) return true;
    if (!row || typeof row !== 'object' || !Object.isFrozen(row)) return false;
    for (const key of keys) if (!Object.hasOwn(Object.getOwnPropertyDescriptor(row, key) ?? {}, 'value')) return false;
    verified.add(row);
    return true;
  }
  return rows => {
    if (cache.has(rows)) return cache.get(rows);
    // A frozen array's own methods can supply different records on the next frame.
    let fixed =
      Array.isArray(rows) &&
      Object.isFrozen(rows) &&
      Object.getPrototypeOf(rows) === Array.prototype &&
      !Object.hasOwn(rows, Symbol.iterator) &&
      !Object.hasOwn(rows, 'map') &&
      !Object.hasOwn(rows, 'constructor');
    for (let i = 0; fixed && i < rows.length; i++) fixed = stable(Object.getOwnPropertyDescriptor(rows, i)?.value);
    const view = build(rows, fixed);
    if (fixed) cache.set(rows, view);
    return view;
  };
}
function checkChartStructure(root) {
  // Imports and drafts, steps 6–7. List the first depth error and every lyric key in order, including collisions.
  const errors = new Set(),
    tooDeep = issue('tooDeep', '');
  function visit(value, path, depth) {
    if (depth > MAX_DEPTH) errors.add(tooDeep);
    else if (Array.isArray(value)) value.forEach((item, i) => visit(item, join(path, i), depth + 1));
    else if (isPlainObject(value))
      for (const key of Object.keys(value).sort()) {
        const child = join(path, key);
        if (LYRIC_KEYS.has(key.toLowerCase())) errors.add(issue('lyricField', child, key));
        visit(value[key], child, depth + 1);
      }
  }
  visit(root, '', 0);
  if (errors.size) return { errors: [...errors] };
  try {
    return { chart: decodeChart(root, '') };
  } catch (error) {
    if (error instanceof Malformed) return { errors: [issue('malformed', error.path)] };
    throw error;
  }
}
function withUnknownFields(root, fields) {
  const unknown = isPlainObject(fields) ? fields : {};
  for (const key of Object.keys(unknown)) {
    // A known field written now wins; defineProperty keeps a key such as "__proto__" a plain key.
    if (!Object.hasOwn(root, key))
      Object.defineProperty(root, key, { value: unknown[key], enumerable: true, writable: true, configurable: true });
  }
  return root;
}
/** Drafts use the importer's structure checks but can still need semantic fixes before sharing. */ function readDraftChart(
  chart
) {
  if (!isPlainObject(chart) || !isPlainObject(chart.song) || !isPlainObject(chart.credits)) return null;
  const editable = {
    ...chart,
    song: { title: '', artist: '', duration: 0, ...chart.song },
    credits: { authors: [], permission: 'original', ...chart.credits },
  };
  const { unknownFields, ...file } = editable;
  return checkChartStructure(withUnknownFields(file, unknownFields)).errors ? null : editable;
}
// spec/README.md §13: `tradition:<id>` must stay a valid mixRef once a proposal is accepted.
const MIX_ID = /^[a-z0-9][a-z0-9._-]{0,53}$/,
  MIX_POSITIONS = ['intro', 'afterMix', 'interlude', 'chorusLead', 'outro', 'verse'];
const isString = value => typeof value === 'string',
  validMixID = id => isString(id) && MIX_ID.test(id);
const mixBars = (bars, max = Infinity) =>
  Array.isArray(bars) &&
  bars.length === 2 &&
  bars.every(Number.isInteger) &&
  !(bars[0] < 1 || bars[0] > bars[1] || bars[1] > max);
const knownPositions = positions =>
  Array.isArray(positions) && positions.every(position => MIX_POSITIONS.includes(position));
/** Reject a malformed entry before reserving its ID. Report partial errors during repository checks. */ function readableEntry(
  entry
) {
  const strings = list => Array.isArray(list) && list.every(isString);
  return (
    [entry.id, entry.name, entry.kind, entry.text, entry.romaji].every(isString) &&
    Array.isArray(entry.bars) &&
    entry.bars.every(Number.isInteger) &&
    strings(entry.positions) &&
    strings(entry.sources) &&
    [entry.retrieved, entry.note, entry.readingNote].every(value => value == null || isString(value))
  );
}
/** The usable built-in entries in file order. With report, check every rule for publication (§13). */ function inspectLibrary(
  library,
  report
) {
  let headerOK = true;
  const reject = code => {
    headerOK = false;
    report?.(code);
  };
  const nonBlank = text => isString(text) && !isBlank(text);
  if (library.format !== 'liveglow-cheer-mix-library' || library.version !== 1) reject('format');
  if (library.license !== 'CC0-1.0') reject('license');
  if (!nonBlank(library.credit)) reject('credit');
  if (!isString(library.retrieved) || !isDay(library.retrieved)) reject('date');
  const sources = isPlainObject(library.sources) ? library.sources : {};
  if (!Object.keys(sources).length || !Object.values(sources).every(url => isString(url) && isWebURL(url)))
    reject('sourceURLs');
  if (!Array.isArray(library.entries)) {
    reject('entries');
    return [];
  }
  if (!headerOK && !report) return [];
  const ids = new Set();
  return library.entries.filter((entry, index) => {
    let valid = true;
    const fail = code => {
      valid = false;
      report?.(code, entry, index);
    };
    if (!entry || typeof entry !== 'object') {
      fail('object');
      return false;
    }
    if (!report && !readableEntry(entry)) return false;
    if (!validMixID(entry.id)) fail('id');
    else if (ids.has(entry.id)) fail('duplicateID');
    else ids.add(entry.id);
    if (!nonBlank(entry.name)) fail('name');
    if (!isChant(entry.kind)) fail('kind');
    const textOK =
      nonBlank(entry.text) && parseSlots(entry.text) !== null && length(entry.text) <= (TEXT_LIMIT[entry.kind] ?? 0);
    if (!textOK) fail('text');
    if (!nonBlank(entry.romaji)) fail('romaji');
    const { bars, readings } = entry;
    if (!mixBars(bars)) fail('bars');
    if (!knownPositions(entry.positions)) fail('positions');
    if (
      !Array.isArray(entry.sources) ||
      entry.sources.length < 2 ||
      new Set(entry.sources).size !== entry.sources.length ||
      !entry.sources.every(code => Object.hasOwn(sources, code))
    )
      fail('sources');
    for (const key of ['note', 'readingNote', 'retrieved']) {
      const value = entry[key];
      if (
        value !== undefined &&
        (report || value !== null) &&
        (!isString(value) || (key === 'retrieved' && !isDay(value)))
      )
        fail(key);
    }
    const lists =
      readings && [readings.kana, readings.romaji].every(list => Array.isArray(list) && list.every(isString));
    if (!lists || !textOK || !readingsFit(readings, { kind: entry.kind, text: entry.text })) fail('readings');
    return valid;
  });
}
// Fold width variants only. Keep circled digits distinct and preserve kana voicing when folding Latin accents.
const WIDTH_FORMS = /[\uFF01-\uFF5E\uFF61-\uFFDC\uFFE0-\uFFEE]/gu,
  DIACRITICS = /[\u0300-\u036F\u1AB0-\u1AFF\u1DC0-\u1DFF\u20D0-\u20FF\uFE20-\uFE2F]/gu;
function normalizedName(text) {
  // Consume an unclosed tail once. Searching from every '<' would take quadratic time.
  const plain = text.includes('<') ? text.replace(/<[^>]*>?/g, tag => (tag.endsWith('>') ? '' : tag)) : text;
  if (typeof plain === 'string' && !/[^\x00-\x7F]/.test(plain)) return plain.toLowerCase().replace(/[^a-z0-9]/g, '');
  return plain
    .replace(WIDTH_FORMS, c => c.normalize('NFKC'))
    .normalize('NFD')
    .replace(DIACRITICS, '')
    .normalize('NFC')
    .toUpperCase()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}
/** §8 allows three seconds or 1.5% of the playing recording, whichever is greater. */ const durationTolerance =
  duration => Math.max(3, duration * 0.015);
const durationMatches = (file, playing) =>
  file.duration > 0 &&
  playing.duration > 0 &&
  Math.abs(file.duration - playing.duration) <= durationTolerance(playing.duration);
/** §8: how surely a file's song is the playing recording: 'isrc', 'catalog', 'metadata' or null. */ function matchSong(
  file,
  playing
) {
  const mine = file.isrc ? normalizedISRC(file.isrc) : '',
    theirs = playing.isrc ? normalizedISRC(playing.isrc) : '';
  if (mine && theirs) return mine === theirs ? 'isrc' : null;
  if (file.appleMusicID && file.appleMusicID === playing.appleMusicID) return 'catalog';
  const title = normalizedName(file.title),
    artist = normalizedName(file.artist);
  return title !== '' &&
    artist !== '' &&
    title === normalizedName(playing.title) &&
    artist === normalizedName(playing.artist) &&
    durationMatches(file, playing)
    ? 'metadata'
    : null;
}
module.exports = {
  FORMAT,
  VERSION,
  MAX_BYTES,
  MAX_EVENTS,
  MAX_MEMBERS,
  NAME_LIMIT,
  MIN_EVENT_LENGTH,
  isFormatWarning,
  hasBOM,
  readJSON,
  roundSeconds,
  memo,
  rowView,
  sortedEvents,
  KINDS,
  isChant,
  TEXT_LIMIT,
  PERMISSIONS,
  SOURCE_KINDS,
  mixLibrary: { ID: MIX_ID, POSITIONS: MIX_POSITIONS, validMixID, mixBars, knownPositions, inspectLibrary },
  videoRules,
  MAX_VIDEOS,
  VIDEO_PLATFORMS,
  VIDEO_KINDS,
  VIDEO_START,
  VIDEO_PAGES,
  videoKey,
  isPlainObject,
  isString,
  LANGUAGE_LIMIT,
  isLanguageTag,
  normalizedLanguage,
  parse,
  sharingOf,
  withUnknownFields,
  readDraftChart,
  chartForFile,
  writeChart,
  readingsForFile: readings.forFile,
  scanText,
  matchSong,
  durationMatches,
  durationTolerance,
  normalizedName,
  normalizedISRC,
  words,
  splitWords,
  wordCount,
  parseSlots,
  readingsFit,
  trimmed,
  length,
  isBlank,
  hasNewline,
  splitLines,
  isMemberColor,
  NAME_JOIN,
  isWebURL,
  isDay,
};
