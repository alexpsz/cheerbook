'use strict'; // Keep LRC, plain lyrics and LRCLIB results local to the listener. Shared charts contain no lyrics.
const cheer = require('./cheer'),
  { memo, roundSeconds: ms } = cheer,
  { bucket } = require('./occurrences');
const STAMP = /(\d+):(\d{1,2})(?:[.:](\d{1,3}))?/,
  LINE_STAMP = new RegExp('^' + STAMP.source + '$');
const WORD_STAMP = new RegExp('<[ \\t]*' + STAMP.source + '[ \\t]*>', 'g'),
  TAG = /^([A-Za-z#][A-Za-z0-9_#-]*)[ \t]*:([\s\S]*)$/,
  TEXT_META = ['ti', 'ar', 'al', 'by'];
const timedText = (start, end, text) => ({
  start: ms(start),
  ...(end !== undefined && end > start ? { end: ms(end) } : {}),
  text,
});
const clock = ([, minutes, seconds, fraction]) =>
  Number(minutes) * 60 + Number(seconds) + (fraction === undefined ? 0 : Number(fraction) / 10 ** fraction.length);
const splitLines = text => text.split(text.includes('\r') ? /\r\n?|\n/ : '\n');
/** Words preserve internal spacing. Text before the first stamp starts with the line. */ function readWords(
  rest,
  lineStart
) {
  if (!rest.includes('<')) return { text: rest, words: null };
  const words = [];
  let start = lineStart,
    offset = 0;
  const append = segment => {
    if (!cheer.isBlank(segment)) words.push({ start, text: segment });
    else if (words.length) words.at(-1).text += segment;
  };
  for (const stamp of rest.matchAll(WORD_STAMP)) {
    append(rest.slice(offset, stamp.index));
    start = clock(stamp);
    if (words.length) words.at(-1).end ??= start;
    offset = stamp.index + stamp[0].length;
  }
  if (!offset) return { text: rest, words: null };
  append(rest.slice(offset));
  if (!words.length) return { text: '', words: null };
  words[0].text = cheer.trimmed(words[0].text, 'start');
  words.at(-1).text = cheer.trimmed(words.at(-1).text, 'end');
  return { text: words.map(word => word.text).join(''), words };
}
function parseLRC(text) {
  // Repeat ties keep file order. Positive offsets advance. Timed blanks end lines. Report 1-based numbers without lyrics.
  if (typeof text !== 'string') throw new TypeError('parseLRC expects a string');
  const meta = {},
    warnings = [],
    entries = [];
  let offset = 0;
  splitLines(text).forEach((raw, index) => {
    const line = index + 1,
      stamps = [];
    let rest = cheer.trimmed(raw);
    while (rest.startsWith('[')) {
      const close = rest.indexOf(']');
      if (close < 0) break;
      const body = cheer.trimmed(rest.slice(1, close)),
        stamp = LINE_STAMP.exec(body);
      if (!stamp && stamps.length) break; // After the first time code a bracket may be part of the lyrics.
      rest = cheer.trimmed(rest.slice(close + 1));
      if (stamp) {
        stamps.push(clock(stamp));
        continue;
      }
      const tag = TAG.exec(body);
      if (!tag) return warnings.push({ line, code: /^\d+\s*:/.test(body) ? 'badTime' : 'untimedLine' });
      const key = tag[1].toLowerCase(),
        value = cheer.trimmed(tag[2]);
      if (TEXT_META.includes(key)) {
        if (value) meta[key] = value;
      } else if (key === 'length') {
        const time = LINE_STAMP.exec(value);
        if (time) meta.length = clock(time);
        else if (/^\d+(?:\.\d+)?$/.test(value)) meta.length = Number(value);
        else if (value) warnings.push({ line, code: 'badLength' });
      } else if (key === 'offset') {
        if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) offset = Number(value);
        else warnings.push({ line, code: 'badOffset' });
      } else warnings.push({ line, code: 'unknownTag', detail: key });
    }
    if (!stamps.length) return rest && warnings.push({ line, code: 'untimedLine' });
    const content = readWords(rest, stamps[0]);
    for (const start of stamps) entries.push({ start, ...content, shift: start - stamps[0] });
  });
  const shiftBy = offset / 1000,
    move = time => Math.max(0, time - shiftBy);
  for (const entry of entries) entry.start = move(entry.start);
  const lines = [],
    blankStarts = new Set(entries.filter(row => !row.text).map(row => row.start));
  entries.sort((a, b) => a.start - b.start);
  let next = 0;
  for (const { start, text, words, shift } of entries) {
    if (!text) continue;
    while (next < entries.length && entries[next].start <= start) next++;
    const nextStart = entries[next]?.start,
      wordEnd = word => (word.end === undefined ? nextStart : move(word.end + shift));
    const end = words ? wordEnd(words.at(-1)) : blankStarts.has(nextStart) ? nextStart : undefined,
      out = timedText(start, end, text);
    if (words) out.words = words.map(word => timedText(move(word.start + shift), wordEnd(word), word.text));
    lines.push(out);
  }
  if (meta.length !== undefined) meta.length = ms(meta.length);
  return { lines, meta, warnings };
}
/** Use the declared track length, or leave ten seconds after the final timed line. */ function durationFromLyrics(
  lyrics
) {
  if (!Array.isArray(lyrics?.lines) || !cheer.isPlainObject(lyrics.meta)) return null;
  const { length } = lyrics.meta;
  if (Number.isFinite(length) && length > 0 && length <= 7200) return { duration: length, source: 'length' };
  const line = lyrics.lines.findLast(line => Number.isFinite(line?.start));
  if (!line) return null;
  const lastTime = Number.isFinite(line.end) ? line.end : line.start;
  return { duration: ms(Math.min(7200, lastTime + 10)), source: 'lastLine' };
}
/** Display only. Keep one blank line between stanzas and omit outer blank lines. */ function parsePlain(text) {
  if (typeof text !== 'string') throw new TypeError('parsePlain expects a string');
  const lines = [];
  for (const row of splitLines(cheer.trimmed(text))) {
    const line = cheer.trimmed(row);
    if (line || lines.at(-1)?.text) lines.push({ text: line });
  }
  return { lines, meta: {}, warnings: [] };
}
const OVERLAP_WEIGHT = 8; // §10.2. Visit the shortest qualifying run at every start, stopping early for yes/no checks.
const weight = code => (code >= 0x2e80 ? 2 : 1),
  units = code => (code > 0xffff ? 2 : 1);
function someWindow(input, visit) {
  const text = cheer.normalizedName(input);
  let start = 0,
    end = 0,
    total = 0;
  for (;;) {
    while (total < OVERLAP_WEIGHT) {
      if (end === text.length) return false;
      const right = text.codePointAt(end);
      total += weight(right);
      end += units(right);
    }
    if (visit(text.slice(start, end))) return true;
    const left = text.codePointAt(start);
    total -= weight(left);
    start += units(left);
  }
}
function literalText(text) {
  if (typeof text === 'string' && !text.includes('{') && !text.includes('}')) return text;
  const tokens = cheer.parseSlots(text);
  return tokens
    ? tokens
        .filter(token => token.literal !== undefined)
        .map(token => token.literal)
        .join(' ')
    : text;
}
const strings = list => (Array.isArray(list) ? list.filter(item => typeof item === 'string') : []);
function eachLine(lines, visit) {
  if (Array.isArray(lines))
    lines.forEach((line, i) =>
      visit(typeof line === 'string' ? line : line && typeof line.text === 'string' ? line.text : '', i)
    );
}
class LyricIndex {
  runs = new Map();
  constructor(lines) {
    eachLine(lines, (text, i) =>
      someWindow(text, run => {
        const hits = bucket(this.runs, run);
        if (hits.at(-1) !== i) hits.push(i);
      })
    );
  }
}
const indexLyrics = lines => (lines instanceof LyricIndex ? lines : new LyricIndex(lines));
function lyricIssues(chart, lines) {
  const events = Array.isArray(chart?.events) ? chart.events : [],
    note = typeof chart?.credits?.note === 'string' ? chart.credits.note : '';
  const known = lines instanceof LyricIndex ? lines.runs : new Set();
  eachLine(lines, text =>
    someWindow(text, run => {
      known.add(run);
    })
  );
  const hasText = event => typeof event?.text === 'string' && event.text !== '';
  if (!known.size) return note || events.some(hasText) ? [{ code: 'lyricsUnchecked', path: '' }] : [];
  const contains = run => known.has(run),
    check = text => someWindow(text, contains);
  const chant = memo(text => check(literalText(text))),
    overlaps = memo(check);
  const issues = [],
    report = path => issues.push({ code: 'lyricOverlap', path });
  events.forEach((event, i) => {
    if (!event || typeof event.text !== 'string') return;
    if (chant(event.text)) report(`events[${i}].text`);
    const readings = event.readings;
    if (!readings) return;
    const spoken = strings(readings.kana).concat(strings(readings.romaji)).map(literalText).join(' ');
    if (spoken && overlaps(spoken)) report(`events[${i}].readings`);
  });
  if (note && overlaps(note)) report('credits.note');
  return issues;
}
/** A one-off search indexes the query. Repeated searches use the prepared lyric index. */
function overlappingLines(text, lines, { literal = true } = {}) {
  if (typeof text !== 'string') return [];
  const runs = new Set();
  someWindow(literal ? literalText(text) : text, run => {
    runs.add(run);
  });
  if (!runs.size) return [];
  if (lines instanceof LyricIndex) {
    const found = new Set();
    for (const run of runs) for (const i of lines.runs.get(run) || []) found.add(i);
    return [...found].sort((a, b) => a - b);
  }
  const found = [];
  eachLine(lines, (line, i) => {
    if (someWindow(line, run => runs.has(run))) found.push(i);
  });
  return found;
}
const LRCLIB = 'https://lrclib.net/api'; // LRCLIB (https://lrclib.net/docs): only song metadata is sent. A 404 from /get leads to /search.
function address(path, params) {
  const query = params
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&');
  return `${LRCLIB}/${path}?${query}`;
}
const filled = value => (typeof value === 'string' ? cheer.trimmed(value) || undefined : undefined);
/** Exact lookup requires title, artist and at least one rounded second. Omit album when catalogues disagree. */
function lrclibGetURL({ title, artist, album, duration } = {}) {
  const track = filled(title),
    singer = filled(artist),
    seconds = Number.isFinite(duration) ? Math.round(duration) : 0;
  if (!track || !singer || seconds < 1) return null;
  return address('get', [
    ['track_name', track],
    ['artist_name', singer],
    ['album_name', filled(album)],
    ['duration', String(seconds)],
  ]);
}
function lrclibSearchURL({ title, artist } = {}) {
  const track = filled(title);
  return track
    ? address('search', [
        ['track_name', track],
        ['artist_name', filled(artist)],
      ])
    : null;
}
const preferred = (a, b) => b.rank - a.rank || a.gap - b.gap; // Keep first on ties. No requested duration means zero gap.
function scoreRecording(record, duration) {
  if (
    !record ||
    typeof record !== 'object' ||
    (duration && !(typeof record.duration === 'number' && record.duration > 0))
  )
    return null;
  const gap = duration ? Math.abs(record.duration - duration) : 0;
  return duration && gap > cheer.durationTolerance(duration) ? null : { record, gap, rank: lyricRank(record) };
}
/** §8 requires matching normalized titles and artists, plus a positive duration. */
function pickLRCLIB(results, { title, artist, duration } = {}) {
  const key = songLyricsKey({ title, artist });
  if (!key || !Array.isArray(results) || !Number.isFinite(duration) || duration <= 0) return null;
  let best;
  for (const record of results) {
    const item = scoreRecording(record, duration);
    if (!item || (best && preferred(item, best) >= 0)) continue;
    if (songLyricsKey({ title: record.trackName, artist: record.artistName }) === key) best = item;
  }
  return best?.record ?? null;
}
const recordText = value => (typeof value === 'string' && !cheer.isBlank(value) ? value : null);
/** Read LRCLIB text verbatim, with null for blank or absent fields and false for an absent instrumental flag. */ function fromLRCLIB(
  record
) {
  if (!cheer.isPlainObject(record)) record = Object.create(null);
  return {
    synced: recordText(record.syncedLyrics),
    plain: recordText(record.plainLyrics),
    instrumental: record.instrumental === true,
    duration: Number.isFinite(record.duration) && record.duration > 0 ? record.duration : null,
    title: recordText(record.trackName),
    artist: recordText(record.artistName),
    album: recordText(record.albumName),
  };
}
function lyricRank(record) {
  if (!record || Array.isArray(record)) return 0;
  return recordText(record.syncedLyrics) ? 2 : recordText(record.plainLyrics) ? 1 : 0;
}
/** Search choices in LRCLIB order within each group, with timed lyrics first. */ function lrclibCandidates(results) {
  if (!Array.isArray(results)) return [];
  const timed = [],
    untimed = [];
  for (const record of results) {
    const { title, artist, album, duration, synced, plain } = fromLRCLIB(record);
    if (!title || !artist || (!synced && !plain)) continue;
    const group = synced ? timed : untimed;
    if (group.length < 20) group.push({ record, title, artist, album: album ?? '', duration, synced: Boolean(synced) });
    if (timed.length === 20) break;
  }
  return timed.concat(untimed).slice(0, 20);
}
// LRCLIB asks for client identification and sequential requests spaced 200–500 ms apart.
const LRCLIB_HEADERS = Object.freeze({ 'Lrclib-Client': 'CheerBook-editor/1' }),
  LRCLIB_MAX_REQUESTS = 6,
  LRCLIB_PAUSE = 300;
const LRCLIB_MAX_WAIT = 8; // Maximum Retry-After in seconds.
const OPENER = {
  ')': '(',
  '）': '（',
  ']': '[',
  '］': '［',
  '】': '【',
  '〉': '〈',
  '>': '<',
  '＞': '＜',
  '》': '《',
  '〕': '〔',
};
const WAVES = '〜～~',
  DASH_NOTE = /\s+[-－–—]\s+(.*)$/u;
const VERSION_WORDS =
  /(?:^|[^a-z])(?:ver|version|edit|mix|remix|remaster(?:ed)?|live|from|size|inst|instrumental|short|full|tv|acoustic)(?:[^a-z]|$)|ライブ|コンサート|公演|バージョン/iu;
const QUOTES = [
  ['「', '」'],
  ['『', '』'],
  ['"', '"'],
  ['“', '”'],
  ["'", "'"],
];
const NOT_SUNG = /instrumental|\binst\b|\binst\.|off ?vocal|karaoke|カラオケ|インスト/iu;
const SYMBOL_WORDS = [
  [/≒/gu, ' Nearly Equal '],
  [/≠/gu, ' Not Equal '],
  [/[=＝]/gu, ' Equal '],
];
const COLLAB = /\s*(?:[,、，&＆×✕/／;；]|\s(?:feat\.?|ft\.|featuring|with|and|x)\s)\s*/iu;
const squash = text => text.replace(/\s+/gu, ' ').trim(),
  folded = name => squash(name.normalize('NFKC'));
const unique = list => [...new Set(list.filter(Boolean))];
/** Input has already been squashed. Walk backwards so a series of notes never rescans the title. */ function withoutNotes(
  text
) {
  let end = text.length;
  while (end) {
    const close = text[end - 1],
      open = OPENER[close];
    let start = end - 2;
    if (open) {
      let depth = 1;
      for (; start > 0; start--) {
        if (text[start] === close) depth++;
        else if (text[start] === open && --depth === 0) break;
      }
    } else {
      if (WAVES.includes(close)) while (start > 0 && !WAVES.includes(text[start])) start--; // Paired waves must enclose at least one character.
      if (start <= 0 || start === end - 2) {
        const dash = text.slice(0, end).match(DASH_NOTE);
        if (!dash || !VERSION_WORDS.test(dash[1])) break;
        start = dash.index;
      }
    }
    if (start <= 0) break; // An unmatched bracket or a title made entirely of one note.
    end = text[start - 1] === ' ' ? start - 1 : start;
  }
  return text.slice(0, end);
}
const unquoted = text =>
  text.length > 2 && QUOTES.some(([open, close]) => text.startsWith(open) && text.endsWith(close))
    ? squash(text.slice(1, -1))
    : text;
/** "≒JOY" → "Nearly Equal JOY"; null when the name has no such symbol. */ function spelledOut(name) {
  const expanded = SYMBOL_WORDS.reduce((text, [symbol, words]) => text.replace(symbol, words), name);
  return expanded === name ? null : squash(expanded);
}
/** Keep the typed spelling first, then fold width, remove trailing notes and try the name-specific form. */ function nameVariants(
  name,
  alternate
) {
  const typed = filled(name);
  if (!typed) return [];
  const wide = folded(typed),
    bare = withoutNotes(wide);
  return [typed, wide, bare, alternate(bare)];
}
const lrclibTitleVariants = title => unique(nameVariants(title, unquoted)),
  lrclibArtistVariants = artist => unique(nameVariants(artist, spelledOut));
/** Only an exact title identifies a song. Matching after removing a version suffix offers a choice. */
const titleKey = title => cheer.normalizedName(unquoted(title));
/** Accept a whole credit, one of its artists, their reading or the spelled-out group name. */ function creditMatches(
  credit,
  wanted
) {
  const wide = folded(credit);
  for (const part of new Set([wide, ...wide.split(COLLAB)])) {
    if (wanted.has(cheer.normalizedName(part))) return true;
    const bare = withoutNotes(part),
      note =
        bare !== part &&
        part
          .slice(bare.length)
          .trim()
          .replace(/^[([（［【〈<＜《〔]|[)\]）］】〉>＞》〕]$/gu, '');
    if ([bare !== part && bare, note, spelledOut(bare)].some(name => name && wanted.has(cheer.normalizedName(name))))
      return true;
  }
  return false;
}
function recordingMatch({ title, artist, duration } = {}) {
  // Share spelling and artist checks across all replies to one query.
  const wide = typeof title === 'string' ? folded(title) : '',
    exact = titleKey(wide),
    bare = titleKey(withoutNotes(wide));
  if (!exact) return () => [];
  const wanted = new Set(lrclibArtistVariants(artist).map(cheer.normalizedName).filter(Boolean));
  const length = Number.isFinite(duration) && duration > 0 ? duration : null;
  const sung = !NOT_SUNG.test(title),
    approved = memo(credit => creditMatches(credit, wanted));
  const titleMatch = memo(track => {
    if (sung && NOT_SUNG.test(track)) return null;
    const name = folded(track);
    return titleKey(name) === exact ? 'exact' : bare && titleKey(withoutNotes(name)) === bare ? 'near' : null;
  });
  return (results, near) => {
    const ranked = [];
    if (Array.isArray(results))
      for (const record of results) {
        if (typeof record?.trackName !== 'string' || typeof record.artistName !== 'string') continue;
        const match = titleMatch(record.trackName),
          item = match && scoreRecording(record, length);
        if (!item) continue;
        if (match === 'exact' && wanted.size && approved(record.artistName)) ranked.push(item);
        else if (item.rank) near.push(record);
      }
    return ranked.sort(preferred);
  };
}
function matchLRCLIB(results, song) {
  const near = [],
    matches = recordingMatch(song)(results, near).map(item => item.record);
  return { best: matches[0] ?? null, matches, near };
}
/** Preserve request order and skip duplicate lookup URLs. */ function lrclibQueries({ title, artist, duration } = {}) {
  const titles = lrclibTitleVariants(title);
  if (!titles.length) return [];
  const [typed, , bare, alternate] = nameVariants(artist, spelledOut),
    timed = Number.isFinite(duration) && duration >= 1,
    steps = [],
    searched = new Set();
  const add = (kind, url) => {
    if (url && !steps.some(step => step.url === url)) steps.push({ kind, url });
  };
  const get = (title, artist) => add('get', lrclibGetURL({ title, artist, duration }));
  if (timed) get(titles[0], typed);
  if (typed) add('search', lrclibSearchURL({ title: titles[0], artist: typed }));
  for (const title of titles) {
    const key = title
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();
    if (key && !searched.has(key)) {
      searched.add(key);
      add('search', lrclibSearchURL({ title }));
    }
    if (title !== titles[0] || !timed) continue;
    for (const name of [bare, alternate]) if (name && name !== typed) get(titles.at(-1), name);
  }
  return steps;
}
/** Seconds from a Retry-After header (a number of seconds, or an HTTP date); null when unreadable. */
function retryAfter(value, now = Date.now()) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\s*\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  const when = Date.parse(value);
  return Number.isFinite(when) ? Math.max(0, (when - now) / 1000) : null;
}
function retain(group, record, value = record) {
  // First reply per ID. An unidentified recording matches only itself.
  if (!record || typeof record !== 'object') return false;
  const key = record.id ?? record;
  if (group.has(key)) return false;
  group.set(key, value);
  return true;
}
/** Keep earlier results on failure. A rate-limit retry counts against maxRequests and waits at most maxWait. */
async function lookupLRCLIB(song, io) {
  const { fetch, sleep, signal, options = {}, random = Math.random } = io,
    maxRequests = io.maxRequests ?? LRCLIB_MAX_REQUESTS;
  const pause = io.pause ?? LRCLIB_PAUSE,
    maxWait = io.maxWait ?? LRCLIB_MAX_WAIT,
    timed = Number.isFinite(song?.duration) && song.duration >= 1;
  const steps = lrclibQueries(song),
    match = recordingMatch(song),
    same = new Map(),
    loose = new Map(),
    near = new Map();
  const result = (outcome, record = null, candidates = []) => ({ outcome, record, candidates, requests });
  let requests = 0,
    ending = 'none',
    retry = null,
    best;
  for (let i = 0; i < steps.length;) {
    if (requests >= maxRequests) break;
    if (requests) await sleep(retry ?? pause, signal);
    if (signal?.aborted) return result('aborted');
    const step = steps[i];
    requests++;
    let reply;
    try {
      reply = await fetch(step.url, { ...options, signal, headers: { ...LRCLIB_HEADERS } });
    } catch {
      if (signal?.aborted) return result('aborted');
      ending = 'offline';
      break;
    }
    if (signal?.aborted) return result('aborted');
    if (reply.status === 429 || reply.status === 503) {
      const header = typeof reply.headers?.get === 'function' ? reply.headers.get('Retry-After') : null;
      const seconds = Math.max(retryAfter(header) ?? 1, pause / 1000);
      if (retry !== null || seconds > maxWait || requests >= maxRequests) {
        ending = 'busy';
        break;
      }
      retry = Math.min(maxWait * 1000, Math.ceil(seconds * 1000 * (1 + 0.3 * random())));
      continue;
    }
    i++;
    retry = null;
    if (!reply.ok) continue;
    let data;
    try {
      data = await reply.json();
    } catch {
      if (signal?.aborted) return result('aborted');
      continue;
    }
    if (signal?.aborted) return result('aborted');
    const covers = [];
    for (const item of match(step.kind === 'get' ? [data] : data, covers)) {
      // Keep the highest-ranked hit in each ID's first reply.
      if (retain(same, item.record) && (!best || preferred(item, best) < 0)) best = item;
    }
    for (const record of covers) retain(near, record);
    if (!timed && i === 1 && Array.isArray(data)) for (const record of data) retain(loose, record);
    if (best?.rank === 2) break;
  }
  if (timed && best?.rank) return result('found', best.record);
  const choices = new Map(); // Prefer this song's plain lyrics to another artist's timed ones.
  for (const group of timed ? [near] : [same, loose, near]) {
    for (const choice of lrclibCandidates([...group.values()])) retain(choices, choice.record, choice);
    if (choices.size >= 20) break;
  }
  if (choices.size) return result('candidates', null, [...choices.values()].slice(0, 20));
  const quiet = [...same.values()].find(record => record.instrumental === true);
  return quiet ? result('instrumental', quiet) : result(ending);
}
const SONG_LYRICS_KEEP = 20; // 按歌在本浏览器保留最近 20 首的歌词，切歌时重新读取，歌词不进应援文件。
/** The key lyrics are kept under for a song: its artist and title as matched (§8), or null without both. */ function songLyricsKey(
  song
) {
  if (!song || typeof song !== 'object' || typeof song.title !== 'string' || typeof song.artist !== 'string')
    return null;
  const title = cheer.normalizedName(song.title),
    artist = cheer.normalizedName(song.artist);
  return title && artist ? artist + '\n' + title : null;
}
/** What is kept, without anything that is not a record (the store may hold what an older page left). */ function songLyricsStore(
  store
) {
  if (!cheer.isPlainObject(store)) return {};
  return Object.fromEntries(
    Object.entries(store).filter(
      ([, entry]) =>
        entry &&
        typeof entry === 'object' &&
        typeof entry.text === 'string' &&
        entry.text.trim() &&
        Number.isFinite(entry.at)
    )
  );
}
/** The store with `text` kept for `key` (blank text forgets it), newest first, at most 20 songs. */
function rememberSongLyrics(store, key, text, at) {
  const all = songLyricsStore(store);
  if (typeof key !== 'string' || !key) return all;
  if (typeof text === 'string' && text.trim()) all[key] = { text, at: Number.isFinite(at) ? at : 0 };
  else delete all[key];
  return Object.fromEntries(
    Object.entries(all)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, SONG_LYRICS_KEEP)
  );
}
/** The lyrics kept for `key`, or '' when there are none. */
function songLyrics(store, key) {
  const entry = typeof key === 'string' && key ? songLyricsStore(store)[key] : null;
  return entry ? entry.text : '';
}
/** Older drafts could pair a song with the previous lyrics. Require both LRC tags to match in that case. */
function restoredLyricsOwned(draft, meta, song) {
  if (draft && typeof draft.lyricsOwned === 'boolean') return draft.lyricsOwned;
  const named =
    meta && typeof meta.ti === 'string' && typeof meta.ar === 'string'
      ? songLyricsKey({ title: meta.ti, artist: meta.ar })
      : null;
  return !!named && named === songLyricsKey(song);
}
module.exports = {
  songLyricsKey,
  rememberSongLyrics,
  songLyrics,
  restoredLyricsOwned,
  SONG_LYRICS_KEEP,
  parseLRC,
  parsePlain,
  durationFromLyrics,
  indexLyrics,
  lyricIssues,
  overlappingLines,
  lrclibGetURL,
  lrclibSearchURL,
  lrclibCandidates,
  pickLRCLIB,
  fromLRCLIB,
  LRCLIB_HEADERS,
  LRCLIB_MAX_REQUESTS,
  LRCLIB_PAUSE,
  LRCLIB_MAX_WAIT,
  lrclibTitleVariants,
  lrclibArtistVariants,
  matchLRCLIB,
  lrclibQueries,
  retryAfter,
  lookupLRCLIB,
};
