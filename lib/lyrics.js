'use strict';
// Lyrics for the web cheer editor: reading LRC and plain lyrics, the content-layer lyric check of
// spec/README.md §10 point 2, and helpers for LRCLIB (https://lrclib.net), the public lyrics
// database. Lyrics only time and show cheers; nothing here writes them into a cheer file.
// No dependencies and no I/O: the browser fetches, this module builds addresses and reads replies.
//
// Shared model (also used by lib/editor.js and lib/suggest.js):
//   { lines: [{ start, end?, text, words?: [{ start, end?, text }] }], meta: { ti?, ar?, al?, by?, length? } }
// Times are seconds, rounded to milliseconds; lines are sorted by start; `end` is left out when
// the lyrics do not say when a line or word stops.

const cheer = require('./cheer');

// [mm:ss], [mm:ss.x], [mm:ss.xx], [mm:ss.xxx] and [mm:ss:xx]; minutes may have any number of digits.
const LINE_STAMP = /^(\d+):(\d{1,2})(?:[.:](\d{1,3}))?$/;
// Enhanced LRC word timing inside a line: <mm:ss.xx> (same forms as the line stamps).
const WORD_STAMP = /<[ \t]*(\d+):(\d{1,2})(?:[.:](\d{1,3}))?[ \t]*>/g;
const TAG = /^([A-Za-z#][A-Za-z0-9_#-]*)[ \t]*:([\s\S]*)$/;
const TEXT_META = ['ti', 'ar', 'al', 'by'];

const ms = seconds => Math.round(seconds * 1000) / 1000;
const clock = (minutes, seconds, fraction) =>
  Number(minutes) * 60 + Number(seconds) + (fraction === undefined ? 0 : Number(fraction) / 10 ** fraction.length);
const stripBOM = text => (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);
const splitLines = text => stripBOM(text).split(/\r\n|\r|\n/);

/** Leading (or trailing) white space of the §2 set removed from one end only. */
function trimEdge(text, end) {
  const points = [...text];
  if (end) {
    while (points.length && cheer.isBlank(points[points.length - 1])) points.pop();
  } else {
    let i = 0;
    while (i < points.length && cheer.isBlank(points[i])) i++;
    points.splice(0, i);
  }
  return points.join('');
}

/**
 * The text after a line's time stamps, with enhanced word stamps read out. A segment before the
 * first word stamp starts with the line; a stamp followed by nothing (or only spaces) ends the word
 * before it. Word texts keep their spacing, so joining them gives the line text exactly.
 */
function readWords(rest, lineStart) {
  const stamps = [], parts = [];
  let last = 0, found;
  WORD_STAMP.lastIndex = 0;
  while ((found = WORD_STAMP.exec(rest))) {
    parts.push(rest.slice(last, found.index));
    stamps.push(clock(found[1], found[2], found[3]));
    last = found.index + found[0].length;
  }
  if (!stamps.length) return { text: cheer.trimmed(rest), words: null };
  parts.push(rest.slice(last));
  const words = [];
  const add = (start, segment) => {
    const previous = words[words.length - 1];
    if (previous && previous.end === undefined) previous.end = start;
    if (cheer.isBlank(segment)) { if (previous) previous.text += segment; return; }
    words.push({ start, text: segment });
  };
  if (!cheer.isBlank(parts[0])) words.push({ start: lineStart, text: parts[0] });
  stamps.forEach((start, i) => add(start, parts[i + 1]));
  if (!words.length) return { text: '', words: null };
  words[0].text = trimEdge(words[0].text, false);
  words[words.length - 1].text = trimEdge(words[words.length - 1].text, true);
  return { text: words.map(word => word.text).join(''), words };
}

/**
 * Reads LRC lyrics.
 *
 * Input: the file's text (a leading BOM and CRLF / CR line ends are fine).
 * Output: `{ lines, meta, warnings }`.
 * - `lines`: `[{ start, end?, text, words? }]` sorted by start (file order for equal starts). A line
 *   with several stamps (`[00:12.00][00:45.00]text`) appears once per stamp. A blank timed line is
 *   not a line: it ends the line before it. With enhanced word timing (`<mm:ss.xx>`), each word
 *   ends where the next word starts, at a trailing stamp, or else where the next line starts, and
 *   the line ends with its last word; without word timing `end` is known only from a blank line.
 * - `meta`: `ti`, `ar`, `al`, `by` (strings) and `length` (seconds) when the file has them.
 *   `[offset:±ms]` is applied to every time with the standard LRC sign (positive shows lyrics
 *   earlier: time = stamp − offset); times that would fall before 0 become 0.
 * - `warnings`: `[{ line, code, detail? }]` with 1-based line numbers. Codes: `unknownTag` (detail:
 *   the tag name, lower case), `badTime` (a stamp that does not parse), `badOffset`, `badLength`,
 *   `untimedLine` (text without a stamp). Warnings never repeat lyric text.
 * Failure: throws TypeError only when `text` is not a string; anything else in the text is
 * skipped. A file with no timed lines gives `lines: []` (the UI can fall back to parsePlain).
 */
function parseLRC(text) {
  if (typeof text !== 'string') throw new TypeError('parseLRC expects a string');
  const meta = {}, warnings = [], entries = [];
  let offset = 0;
  const readTag = (key, value, line) => {
    if (TEXT_META.includes(key)) {
      if (value !== '') meta[key] = value;
    } else if (key === 'length') {
      const stamp = LINE_STAMP.exec(value);
      if (/^\d+(?:\.\d+)?$/.test(value)) meta.length = Number(value);
      else if (stamp) meta.length = clock(stamp[1], stamp[2], stamp[3]);
      else if (value !== '') warnings.push({ line, code: 'badLength' });
    } else if (key === 'offset') {
      if (/^[+-]?\d+(?:\.\d+)?$/.test(value)) offset = Number(value);
      else warnings.push({ line, code: 'badOffset' });
    } else {
      warnings.push({ line, code: 'unknownTag', detail: key });
    }
  };

  splitLines(text).forEach((raw, index) => {
    const line = index + 1;
    let rest = cheer.trimmed(raw);
    const stamps = [];
    let warned = false;
    while (rest.startsWith('[')) {
      const close = rest.indexOf(']');
      if (close < 0) break;
      const body = cheer.trimmed(rest.slice(1, close));
      const stamp = LINE_STAMP.exec(body);
      if (stamp) {
        stamps.push(clock(stamp[1], stamp[2], stamp[3]));
      } else if (stamps.length) {
        break;   // Text that happens to start with a bracket.
      } else {
        const tag = TAG.exec(body);
        if (!tag) {
          if (/^\d+\s*:/.test(body)) { warnings.push({ line, code: 'badTime' }); warned = true; }
          break;
        }
        readTag(tag[1].toLowerCase(), cheer.trimmed(tag[2]), line);
      }
      rest = cheer.trimmed(rest.slice(close + 1));
    }
    if (!stamps.length) {
      if (rest !== '' && !warned) warnings.push({ line, code: 'untimedLine' });
      return;
    }
    const { text: lineText, words } = readWords(rest, stamps[0]);
    for (const start of stamps) {
      const shift = start - stamps[0];
      entries.push({
        start, text: lineText, order: entries.length,
        words: words && words.map(word => ({ start: word.start + shift, end: word.end === undefined ? undefined : word.end + shift, text: word.text })),
      });
    }
  });

  const move = time => (time === undefined ? undefined : Math.max(0, time - offset / 1000));
  for (const entry of entries) {
    entry.start = move(entry.start);
    if (entry.words) for (const word of entry.words) { word.start = move(word.start); word.end = move(word.end); }
  }
  entries.sort((a, b) => a.start - b.start || a.order - b.order);

  const lines = [];
  const blankStarts = new Set(entries.filter(entry => entry.text === '').map(entry => entry.start));
  let next = 0;
  entries.forEach(entry => {
    if (entry.text === '') return;
    while (next < entries.length && entries[next].start <= entry.start) next++;
    const nextStart = next < entries.length ? entries[next].start : undefined;
    let end;
    if (entry.words) {
      const last = entry.words[entry.words.length - 1];
      if (last.end === undefined) last.end = nextStart;
      end = last.end;
    } else if (blankStarts.has(nextStart)) {
      end = nextStart;
    }
    const out = { start: ms(entry.start) };
    if (end !== undefined && end > entry.start) out.end = ms(end);
    out.text = entry.text;
    if (entry.words) {
      out.words = entry.words.map(word => {
        const timed = { start: ms(word.start) };
        if (word.end !== undefined && word.end > word.start) timed.end = ms(word.end);
        timed.text = word.text;
        return timed;
      });
    }
    lines.push(out);
  });
  if (meta.length !== undefined) meta.length = ms(meta.length);
  return { lines, meta, warnings };
}

/** Use the declared track length, or leave ten seconds after the final timed line. */
function durationFromLyrics(lyrics) {
  if (!Array.isArray(lyrics?.lines) || !lyrics.meta || typeof lyrics.meta !== 'object' || Array.isArray(lyrics.meta)) return null;
  const { length } = lyrics.meta;
  if (Number.isFinite(length) && length > 0 && length <= 7200) return { duration: length, source: 'length' };
  const line = lyrics.lines.findLast(line => Number.isFinite(line?.start));
  if (!line) return null;
  const lastTime = Number.isFinite(line.end) ? line.end : line.start;
  return { duration: ms(Math.min(7200, lastTime + 10)), source: 'lastLine' };
}

/**
 * Reads unsynced (plain) lyrics for display only.
 *
 * Input: text (BOM and CRLF fine). Output: `{ lines: [{ text }], meta: {}, warnings: [] }`, the
 * same shape as parseLRC but without times: each line trimmed (§2 white space), runs of blank
 * lines kept as one `{ text: '' }` stanza break, and blank lines at the start and end dropped.
 * Failure: throws TypeError only when `text` is not a string.
 */
function parsePlain(text) {
  if (typeof text !== 'string') throw new TypeError('parsePlain expects a string');
  const lines = [];
  for (const raw of splitLines(text)) {
    const line = cheer.trimmed(raw);
    if (line === '' && (!lines.length || lines[lines.length - 1].text === '')) continue;
    lines.push({ text: line });
  }
  if (lines.length && lines[lines.length - 1].text === '') lines.pop();
  return { lines, meta: {}, warnings: [] };
}

// §10 point 2, ported from Liveglow's CheerLyricsGuard (CheerTimeline.swift): texts are
// normalized as in §8, name slots removed, and two texts overlap when they share a run of
// characters weighing 8 or more (a character at U+2E80 or above weighs 2, any other 1).
const OVERLAP_WEIGHT = 8;

/** From every position, the shortest run reaching the weight; sharing a run means sharing one of these. */
function windows(text) {
  const points = [...text];
  const out = [];
  for (let start = 0; start < points.length; start++) {
    let weight = 0, end = start;
    while (end < points.length && weight < OVERLAP_WEIGHT) { weight += points[end].codePointAt(0) >= 0x2E80 ? 2 : 1; end++; }
    if (weight < OVERLAP_WEIGHT) break;
    out.push(points.slice(start, end).join(''));
  }
  return out;
}

/** Only the literal words of a chant (CheerSlots.literalText): slots dropped, pieces joined by a space. */
function literalText(text) {
  const tokens = cheer.parseSlots(text);
  return tokens ? tokens.filter(token => token.literal !== undefined).map(token => token.literal).join(' ') : text;
}

const lineText = line => (typeof line === 'string' ? line : line && typeof line.text === 'string' ? line.text : '');
const strings = list => (Array.isArray(list) ? list.filter(item => typeof item === 'string') : []);

/**
 * The content-layer lyric check of spec/README.md §10 point 2, as Liveglow runs it on import and
 * before sharing (CheerLyricsGuard.overlaps / cannotCheck in CheerTimeline.swift).
 *
 * Input: `chart` with `events` (each with optional `text` and `readings: { kana?, romaji? }`) and
 * `credits.note`, as lib/cheer.js `parse` returns it or the editor holds it; `lyricTexts`, the
 * loaded lyric lines as strings or `{ text }` objects (parseLRC / parsePlain lines work).
 * Output, both warnings that do not affect the file's validity:
 * - `[{ code: 'lyricsUnchecked', path: '' }]` when no lyric line is long enough to compare (none
 *   loaded, or all shorter than the weight 8) and the chart has text (an event text or the note);
 * - otherwise `[{ code: 'lyricOverlap', path }]` for each text that shares a run with the lyrics:
 *   `events[i].text`, `events[i].readings` (kana and romaji compared together) and `credits.note`,
 *   in that order, `i` being the index in `chart.events`; `[]` when nothing overlaps.
 * Failure: never throws for missing or ill-typed fields; they count as absent.
 */
function lyricIssues(chart, lyricTexts) {
  const events = chart && Array.isArray(chart.events) ? chart.events : [];
  const note = chart && chart.credits && typeof chart.credits.note === 'string' ? chart.credits.note : undefined;
  const known = new Set();
  for (const line of Array.isArray(lyricTexts) ? lyricTexts : []) for (const run of windows(cheer.normalizedName(lineText(line)))) known.add(run);
  if (!known.size) {
    const hasText = events.some(event => event && typeof event.text === 'string' && event.text !== '') || (note !== undefined && note !== '');
    return hasText ? [{ code: 'lyricsUnchecked', path: '' }] : [];
  }
  const overlaps = text => windows(cheer.normalizedName(text)).some(run => known.has(run));
  const issues = [];
  events.forEach((event, i) => {
    if (!event || typeof event.text !== 'string') return;
    if (overlaps(literalText(event.text))) issues.push({ code: 'lyricOverlap', path: `events[${i}].text` });
    const readings = event.readings || {};
    const spoken = strings(readings.kana).concat(strings(readings.romaji)).map(literalText).join(' ');
    if (spoken !== '' && overlaps(spoken)) issues.push({ code: 'lyricOverlap', path: `events[${i}].readings` });
  });
  if (note !== undefined && overlaps(note)) issues.push({ code: 'lyricOverlap', path: 'credits.note' });
  return issues;
}

/**
 * Which lyric lines a `lyricOverlap` text shares a run with, so the editor can show the one it
 * repeats next to the issue, as an IDE points to the line a problem is about.
 * Input: `text`, the event text (its literal words are compared, as in `lyricIssues`) or the note
 * when `{ literal: false }`; `lyricTexts`, the same lines `lyricIssues` takes.
 * Output: the indexes of every line sharing a run, in order; [] when none. Never throws.
 */
function overlappingLines(text, lyricTexts, { literal = true } = {}) {
  if (typeof text !== 'string' || !Array.isArray(lyricTexts)) return [];
  const runs = new Set(windows(cheer.normalizedName(literal ? literalText(text) : text)));
  if (!runs.size) return [];
  const found = [];
  lyricTexts.forEach((line, i) => { if (windows(cheer.normalizedName(lineText(line))).some(run => runs.has(run))) found.push(i); });
  return found;
}

// LRCLIB (https://lrclib.net/docs). The browser sends the request; these helpers only build the
// address and read the JSON reply. Fields relied on, in a track record from /api/get or in each
// element of the /api/search array:
//   trackName, artistName, albumName  strings
//   duration                          number, seconds
//   instrumental                      boolean (true: no lyrics, the track is instrumental)
//   plainLyrics                       string or null, unsynced text
//   syncedLyrics                      string or null, LRC text (line stamps; parse with parseLRC)
// /api/get answers 404 (JSON `{ code: 404, name: "TrackNotFound", … }`) when it knows no such
// track; then search. Only the title, artist, album and duration are sent, never anything personal.
const LRCLIB = 'https://lrclib.net/api';

function address(path, params) {
  const query = params.filter(([, value]) => value !== undefined).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  return `${LRCLIB}/${path}?${query}`;
}
const filled = value => (typeof value === 'string' && !cheer.isBlank(value) ? cheer.trimmed(value) : undefined);

/**
 * Address for LRCLIB's exact lookup, `GET https://lrclib.net/api/get`.
 *
 * Input: `{ title, artist, album?, duration }` (duration in seconds, sent rounded to whole seconds;
 * LRCLIB matches it within about two seconds). `album` is sent only when given: Liveglow leaves it
 * out because catalogs name albums differently and a mismatch hides the right track.
 * Output: the URL string, or null when the title or artist is blank or the duration is not a
 * number of at least one second (the lookup cannot work; use search instead).
 */
function lrclibGetURL({ title, artist, album, duration } = {}) {
  const track = filled(title), singer = filled(artist);
  const seconds = typeof duration === 'number' && Number.isFinite(duration) ? Math.round(duration) : 0;
  if (!track || !singer || seconds < 1) return null;
  return address('get', [['track_name', track], ['artist_name', singer], ['album_name', filled(album)], ['duration', String(seconds)]]);
}

/**
 * Address for LRCLIB's search, `GET https://lrclib.net/api/search` (replies with an array of track
 * records, best matches first by LRCLIB's own ranking).
 *
 * Input: `{ title, artist? }`; leave the artist out for a broader search when the catalog may
 * spell it differently. Output: the URL string, or null when the title is blank.
 */
function lrclibSearchURL({ title, artist } = {}) {
  const track = filled(title);
  if (!track) return null;
  return address('search', [['track_name', track], ['artist_name', filled(artist)]]);
}

/**
 * The search result that is this song, by the metadata rule of spec/README.md §8: normalized
 * title and artist equal and non-empty (lib/cheer.js `normalizedName`), both durations above 0
 * and within max(3 s, 1.5 % of the song's duration).
 *
 * Input: `results`, the parsed /api/search reply (an array; anything else counts as empty);
 * `{ title, artist, duration }` of the song being edited.
 * Output: the chosen record (the same object), or null when none matches. Among matches, a record
 * with synced lyrics beats one with plain lyrics only, which beats one with neither (an
 * instrumental mark); then the smaller duration difference; then LRCLIB's order.
 */
function pickLRCLIB(results, { title, artist, duration } = {}) {
  if (!Array.isArray(results)) return null;
  const wantTitle = typeof title === 'string' ? cheer.normalizedName(title) : '';
  const wantArtist = typeof artist === 'string' ? cheer.normalizedName(artist) : '';
  if (!wantTitle || !wantArtist || !(typeof duration === 'number' && duration > 0 && Number.isFinite(duration))) return null;
  const tolerance = Math.max(3, duration * 0.015);
  let best = null, bestRank = -1, bestGap = Infinity;
  for (const record of results) {
    if (!record || typeof record !== 'object' || typeof record.trackName !== 'string' || typeof record.artistName !== 'string') continue;
    if (cheer.normalizedName(record.trackName) !== wantTitle || cheer.normalizedName(record.artistName) !== wantArtist) continue;
    if (!(typeof record.duration === 'number' && record.duration > 0)) continue;
    const gap = Math.abs(record.duration - duration);
    if (!(gap <= tolerance)) continue;
    const { synced, plain } = fromLRCLIB(record);
    const rank = synced ? 2 : plain ? 1 : 0;
    if (rank > bestRank || (rank === bestRank && gap < bestGap)) { best = record; bestRank = rank; bestGap = gap; }
  }
  return best;
}

/**
 * The parts of one LRCLIB track record the editor uses.
 *
 * Input: a record from /api/get or /api/search. Output: `{ synced, plain, instrumental, duration,
 * title, artist, album }`: `synced` (LRC text for parseLRC) and `plain` (for parsePlain) are
 * strings or null (blank counts as null); `instrumental` is true only when LRCLIB says so;
 * `duration` is seconds or null; `title`, `artist`, `album` are LRCLIB's names or null.
 * Failure: never throws; anything that is not a record gives all nulls and `instrumental: false`.
 */
function fromLRCLIB(record) {
  const valid = record && typeof record === 'object' && !Array.isArray(record);
  const text = key => (valid && typeof record[key] === 'string' && !cheer.isBlank(record[key]) ? record[key] : null);
  return {
    synced: text('syncedLyrics'),
    plain: text('plainLyrics'),
    instrumental: Boolean(valid && record.instrumental === true),
    duration: valid && typeof record.duration === 'number' && Number.isFinite(record.duration) && record.duration > 0 ? record.duration : null,
    title: text('trackName'),
    artist: text('artistName'),
    album: text('albumName'),
  };
}

/** Search choices in LRCLIB order within each group, with timed lyrics first. */
function lrclibCandidates(results) {
  if (!Array.isArray(results)) return [];
  const timed = [], untimed = [];
  for (const record of results) {
    const { title, artist, album, duration, synced, plain } = fromLRCLIB(record);
    if (!title || !artist || (!synced && !plain)) continue;
    const group = synced ? timed : untimed;
    if (group.length < 20) group.push({ record, title, artist, album: album ?? '', duration, synced: Boolean(synced) });
    if (timed.length === 20) break;
  }
  return timed.concat(untimed).slice(0, 20);
}

// ---------------------------------------------------------------------------------------------
// Looking a song up in more than one spelling. Catalogues write the same song differently: full-
// or half-width letters, a version note after the title ("(Short ver.)", "〜…〜", " - From …"),
// title quotes, and for groups named with a symbol (=LOVE, ≠ME, ≒JOY) the symbol spelled out
// ("Not Equal Me", "nearly-equal-joy") or a reading added ("=LOVE (イコールラブ)"). The rules are
// generic; no group is named here.

/** Sent with every request so LRCLIB can tell this client apart (lrclib.net/docs, client identification). Site name and version only. */
const LRCLIB_HEADERS = Object.freeze({ 'Lrclib-Client': 'CheerBook-editor/1' });
/** At most this many requests per lookup, sent one after another (LRCLIB asks for sequential requests). */
const LRCLIB_MAX_REQUESTS = 6;
/** Pause before each request after the first, in milliseconds (LRCLIB suggests 200 to 500). */
const LRCLIB_PAUSE = 300;
/** A Retry-After longer than this many seconds ends the lookup instead of waiting. */
const LRCLIB_MAX_WAIT = 8;

const BRACKETS = [['(', ')'], ['（', '）'], ['[', ']'], ['［', '］'], ['【', '】'], ['〈', '〉'], ['<', '>'], ['＜', '＞'], ['《', '》'], ['〔', '〕']];
const WAVE_NOTE = /\s*[〜～~][^〜～~]+[〜～~]\s*$/u;
const DASH_NOTE = /\s+[-－–—]\s+(.*)$/u;
const VERSION_WORDS = /(?:^|[^a-z])(?:ver|version|edit|mix|remix|remaster(?:ed)?|live|from|size|inst|instrumental|short|full|tv|acoustic)(?:[^a-z]|$)|ライブ|コンサート|公演|バージョン/iu;
const QUOTES = [['「', '」'], ['『', '』'], ['"', '"'], ['“', '”'], ['\'', '\'']];
const NOT_SUNG = /instrumental|\binst\b|\binst\.|off ?vocal|karaoke|カラオケ|インスト/iu;
const SYMBOL_WORDS = [[/≒/gu, ' Nearly Equal '], [/≠/gu, ' Not Equal '], [/[=＝]/gu, ' Equal ']];
const COLLAB = /\s*(?:[,、，&＆×✕/／;；]|\s(?:feat\.?|ft\.|featuring|with|and|x)\s)\s*/iu;

const squash = text => text.replace(/\s+/gu, ' ').trim();
const unique = list => list.filter((item, i) => item && list.indexOf(item) === i);

/** The text with one trailing note removed (bracketed, 〜…〜, or " - …" naming a version), or null when there is none. */
function dropNote(text) {
  const last = text.slice(-1);
  for (const [open, close] of BRACKETS) {
    if (last !== close) continue;
    let depth = 0;
    for (let i = text.length - 1; i >= 0; i--) {
      if (text[i] === close && open !== close) depth++;
      else if (text[i] === open && --depth === 0) return i > 0 ? squash(text.slice(0, i)) || null : null;
    }
    return null;
  }
  const wave = text.match(WAVE_NOTE);
  if (wave && wave.index > 0) return squash(text.slice(0, wave.index)) || null;
  const dash = text.match(DASH_NOTE);
  if (dash && dash.index > 0 && VERSION_WORDS.test(dash[1])) return squash(text.slice(0, dash.index)) || null;
  return null;
}

/** The text with every trailing note removed (the text itself when there is none). */
function withoutNotes(text) {
  let current = text;
  for (let next = dropNote(current); next; next = dropNote(current)) current = next;
  return current;
}

function unquoted(text) {
  for (const [open, close] of QUOTES) {
    if (text.length > 2 && text.startsWith(open) && text.endsWith(close)) return squash(text.slice(1, -1));
  }
  return text;
}

/** "≒JOY" → "Nearly Equal JOY"; null when the name has no such symbol. */
function spelledOut(name) {
  if (!SYMBOL_WORDS.some(([symbol]) => name.search(symbol) >= 0)) return null;
  return squash(SYMBOL_WORDS.reduce((text, [symbol, words]) => text.replace(symbol, words), name));
}

/**
 * Spellings of a title to search for, the given one first: as typed, NFKC (full-width letters
 * and signs to their usual forms), without trailing version notes, and without enclosing
 * quotes. Input: the title string. Output: distinct non-empty strings ([] for a blank title).
 */
function lrclibTitleVariants(title) {
  const typed = filled(title);
  if (!typed) return [];
  const wide = squash(typed.normalize('NFKC'));
  const bare = withoutNotes(wide);
  return unique([typed, wide, bare, unquoted(bare)]);
}

/**
 * Spellings of an artist to look up, the given one first: as typed, NFKC, without a trailing
 * reading or note ("=LOVE (イコールラブ)" → "=LOVE"), and with =, ≠, ≒ spelled out in words
 * ("≠ME" → "Not Equal ME"). Output: distinct non-empty strings ([] for a blank artist).
 */
function lrclibArtistVariants(artist) {
  const typed = filled(artist);
  if (!typed) return [];
  const wide = squash(typed.normalize('NFKC'));
  const bare = withoutNotes(wide);
  return unique([typed, wide, bare, spelledOut(bare)]);
}

/**
 * Comparison keys (lib/cheer.js normalizedName). A title's exact key is the name as given; its
 * bare key also drops trailing notes. Only exact titles count as the same song; a title that
 * matches only without its notes ("X (Part 2)" and "X (Part 1)") is offered, never filled in.
 */
const exactTitle = title => cheer.normalizedName(unquoted(squash(String(title).normalize('NFKC'))));
const bareTitle = title => cheer.normalizedName(unquoted(withoutNotes(squash(String(title).normalize('NFKC')))));
/** The user's artist: only the whole name, in its spellings (no splitting: "A & B" is not "A"). */
function wantedArtistKeys(artist) {
  return new Set(lrclibArtistVariants(artist).map(cheer.normalizedName).filter(Boolean));
}
/** A record's credit: the whole credit and each credited artist, each with its reading and spelled-out forms. */
function creditKeys(credit) {
  const keys = new Set();
  const wide = squash(credit.normalize('NFKC'));
  for (const part of [wide, ...wide.split(COLLAB)]) {
    const bare = withoutNotes(part);
    const note = bare !== part ? part.slice(bare.length).trim().replace(/^[([（［【〈<＜《〔]|[)\]）］】〉>＞》〕]$/gu, '') : '';
    for (const name of [part, bare, note, spelledOut(bare) || '']) {
      const key = cheer.normalizedName(name);
      if (key) keys.add(key);
    }
  }
  return keys;
}
const shares = (a, b) => [...a].some(key => b.has(key));

/**
 * Sorts search results for the song being edited, by the rule of `pickLRCLIB` widened to the
 * spellings above: the title is the same (width, case and enclosing quotes aside), the duration within max(3 s, 1.5 %), and
 * the artist matches in any spelling or as one of several credited artists. A record whose
 * title says it is an instrumental or karaoke version only matches a title that says so too.
 *
 * Input: `results` (the parsed reply; anything else counts as empty) and `{ title, artist,
 * duration }`. Output: `{ best, matches, near }`: `matches` are the matching records, synced
 * lyrics before plain before none, then the smaller duration gap, then LRCLIB's order; `best` is
 * the first of them or null; `near` lists records with lyrics whose title and duration match but
 * whose artist does not (a different credit, or a cover), or whose title matches only without
 * its trailing notes, for the maker to choose from. Without a
 * positive duration the duration is not compared.
 */
function matchLRCLIB(results, { title, artist, duration } = {}) {
  const none = { best: null, matches: [], near: [] };
  if (!Array.isArray(results)) return none;
  const exact = typeof title === 'string' ? exactTitle(title) : '', bare = typeof title === 'string' ? bareTitle(title) : '';
  const wantArtist = wantedArtistKeys(artist);
  if (!exact) return none;
  const timed = typeof duration === 'number' && Number.isFinite(duration) && duration > 0;
  const tolerance = timed ? Math.max(3, duration * 0.015) : Infinity;
  const sung = !NOT_SUNG.test(title);
  const ranked = [], near = [];
  results.forEach((record, order) => {
    if (!record || typeof record !== 'object' || typeof record.trackName !== 'string' || typeof record.artistName !== 'string') return;
    if (sung && NOT_SUNG.test(record.trackName)) return;
    const sameTitle = exactTitle(record.trackName) === exact;
    if (!sameTitle && !(bare && bareTitle(record.trackName) === bare)) return;
    const length = typeof record.duration === 'number' && record.duration > 0 ? record.duration : null;
    const gap = timed ? (length === null ? Infinity : Math.abs(length - duration)) : 0;
    if (!(gap <= tolerance)) return;
    const { synced, plain } = fromLRCLIB(record);
    if (sameTitle && wantArtist.size && shares(creditKeys(record.artistName), wantArtist)) ranked.push({ record, rank: synced ? 2 : plain ? 1 : 0, gap, order });
    else if (synced || plain) near.push(record);
  });
  ranked.sort((a, b) => b.rank - a.rank || a.gap - b.gap || a.order - b.order);
  const matches = ranked.map(entry => entry.record);
  return { best: matches[0] ?? null, matches, near };
}

/**
 * The requests of one lookup, in the order to send them. With a duration: the exact lookup,
 * the search by title and artist (as before), then a search by each title spelling alone (any
 * artist spelling then shows up in the results), then the exact lookup with the artist's
 * symbol spelled out. Without a duration there is nothing to match a recording by: searches
 * only. Duplicate addresses are left out; the caller stops at `LRCLIB_MAX_REQUESTS`.
 *
 * Input: `{ title, artist, duration? }`. Output: `[{ kind: 'get' | 'search', url }]` ([] without a title).
 */
function lrclibQueries({ title, artist, duration } = {}) {
  const titles = lrclibTitleVariants(title);
  if (!titles.length) return [];
  const artists = lrclibArtistVariants(artist);
  const timed = typeof duration === 'number' && Number.isFinite(duration) && duration >= 1;
  const steps = [];
  const add = (kind, url) => { if (url && !steps.some(step => step.url === url)) steps.push({ kind, url }); };
  if (timed) add('get', lrclibGetURL({ title: titles[0], artist: artists[0], duration }));
  if (artists.length) add('search', lrclibSearchURL({ title: titles[0], artist: artists[0] }));
  // Spellings LRCLIB would read the same way (it folds width and case) are searched once. The
  // exact lookup with the artist's reading dropped or its symbol spelled out comes after the first
  // title-only search, with the title's plainest spelling.
  const searched = new Set();
  const bare = artists.length ? withoutNotes(squash(artists[0].normalize('NFKC'))) : '';
  titles.forEach((variant, i) => {
    const key = variant.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    if (key && !searched.has(key)) { searched.add(key); add('search', lrclibSearchURL({ title: variant })); }
    if (i === 0 && timed) for (const name of [bare, spelledOut(bare)]) {
      if (name && name !== artists[0]) add('get', lrclibGetURL({ title: titles[titles.length - 1], artist: name, duration }));
    }
  });
  return steps;
}

/** Seconds from a Retry-After header (a number of seconds, or an HTTP date); null when unreadable. */
function retryAfter(value, now = Date.now()) {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (/^\s*\d+(\.\d+)?\s*$/.test(value)) return Number(value);
  const when = Date.parse(value);
  return Number.isFinite(when) ? Math.max(0, (when - now) / 1000) : null;
}

/**
 * Looks a song up on LRCLIB with the requests of `lrclibQueries`, one at a time, and stops at the
 * first match with synced lyrics. Rate limits: a 429 or 503 waits its Retry-After (plus up to
 * 30 % jitter) and tries the same request once more; a wait longer than `LRCLIB_MAX_WAIT`, or a
 * second refusal, ends the lookup as 'busy'. Every request, retries included, counts toward
 * `maxRequests`.
 *
 * Input: `song` `{ title, artist, duration? }`; `io` `{ fetch(url, init), sleep(ms, signal),
 * signal?, options?, random?, maxRequests?, pause?, maxWait? }` (`options` are extra fetch init
 * fields; the client header is added here).
 * Output (a promise): `{ outcome, record, candidates, requests }`:
 * - 'found': `record` is the match (synced or plain lyrics). Only with a duration.
 * - 'instrumental': the match has no lyrics (LRCLIB marks it instrumental); `record` is it.
 * - 'candidates': no sure match; `candidates` (the shape of `lrclibCandidates`) to choose from.
 *   Without a duration this is the normal result: the same song's records first, then what the
 *   search by title and artist found (as before), then the same title under other artists.
 * - 'none', 'busy' (rate limited), 'offline' (the network failed before anything was found),
 *   'aborted' (the signal fired; nothing else is meaningful then).
 * Whatever was found before a failure is still returned.
 */
async function lookupLRCLIB(song, io) {
  const { fetch, sleep, signal, options = {}, random = Math.random } = io;
  const maxRequests = io.maxRequests ?? LRCLIB_MAX_REQUESTS;
  const pause = io.pause ?? LRCLIB_PAUSE, maxWait = io.maxWait ?? LRCLIB_MAX_WAIT;
  const timed = typeof song?.duration === 'number' && Number.isFinite(song.duration) && song.duration >= 1;
  const steps = lrclibQueries(song);
  let requests = 0;
  const same = [], loose = [], near = [];
  const aborted = () => Boolean(signal && signal.aborted);
  // Every reply is parsed anew, so one LRCLIB record comes back from each search as a new object: it is the
  // same record when its id is (a record without an id is only itself).
  const sameRecord = (a, b) => a === b || (a.id !== undefined && a.id !== null && a.id === b.id);
  const keep = (list, records) => { for (const record of records) if (!list.some(kept => sameRecord(kept, record))) list.push(record); };
  const rank = record => { const { synced, plain } = fromLRCLIB(record); return synced ? 2 : plain ? 1 : 0; };
  const gap = record => (typeof record.duration === 'number' ? Math.abs(record.duration - song.duration) : Infinity);
  const finish = ending => {
    if (ending === 'aborted') return { outcome: 'aborted', record: null, candidates: [], requests };
    if (timed && same.length) {
      const best = same.reduce((a, b) => (rank(b) > rank(a) || (rank(b) === rank(a) && gap(b) < gap(a)) ? b : a));
      if (rank(best) > 0) return { outcome: 'found', record: best, candidates: [], requests };
    }
    // Group by group, so a plain record of this song still comes before another artist's synced one.
    const candidates = [];
    for (const group of timed ? [near] : [same, loose, near]) {
      for (const choice of lrclibCandidates(group)) {
        if (candidates.length < 20 && !candidates.some(c => sameRecord(c.record, choice.record))) candidates.push(choice);
      }
    }
    if (candidates.length) return { outcome: 'candidates', record: null, candidates, requests };
    const quiet = same.find(record => record.instrumental === true);
    if (quiet) return { outcome: 'instrumental', record: quiet, candidates: [], requests };
    return { outcome: ending || 'none', record: null, candidates: [], requests };
  };
  const send = async url => {
    for (let attempt = 0; ; attempt++) {
      if (requests >= maxRequests) return { stop: 'none' };
      if (requests > 0 && attempt === 0) await sleep(pause, signal);
      if (aborted()) return { stop: 'aborted' };
      requests++;
      let reply;
      try { reply = await fetch(url, { ...options, signal, headers: { ...LRCLIB_HEADERS } }); }
      catch { return { stop: aborted() ? 'aborted' : 'offline' }; }
      if (aborted()) return { stop: 'aborted' };
      if (reply.status !== 429 && reply.status !== 503) return { reply };
      const header = reply.headers && typeof reply.headers.get === 'function' ? reply.headers.get('Retry-After') : null;
      const seconds = Math.max(retryAfter(header) ?? 1, pause / 1000);
      if (attempt > 0 || seconds > maxWait || requests >= maxRequests) return { stop: 'busy' };
      await sleep(Math.ceil(seconds * 1000 * (1 + 0.3 * random())), signal);
      if (aborted()) return { stop: 'aborted' };
    }
  };
  let ending = null, first = true;
  for (const step of steps) {
    const { reply, stop } = await send(step.url);
    if (stop) { ending = stop; break; }
    const firstSearch = first && step.kind === 'search';
    if (step.kind === 'search') first = false;
    if (!reply.ok) continue;
    let data;
    try { data = await reply.json(); } catch { if (aborted()) { ending = 'aborted'; break; } continue; }
    if (aborted()) { ending = 'aborted'; break; }
    const match = matchLRCLIB(step.kind === 'get' ? [data] : data, song);
    keep(same, match.matches);
    keep(near, match.near);
    // Without a duration the first search by title and artist is listed whole, as before.
    if (!timed && firstSearch && Array.isArray(data)) keep(loose, data);
    if (same.some(record => fromLRCLIB(record).synced)) break;
  }
  return finish(ending);
}

// 歌词只在访客的浏览器里，不进应援文件。按歌记住，换一首谱时换上那首上次用的歌词，
// 不把上一首的歌词留在新谱上。最近 20 首。
const SONG_LYRICS_KEEP = 20;

/** The key lyrics are kept under for a song: its artist and title as matched (§8), or null without both. */
function songLyricsKey(song) {
  if (!song || typeof song !== 'object' || typeof song.title !== 'string' || typeof song.artist !== 'string') return null;
  const title = cheer.normalizedName(song.title), artist = cheer.normalizedName(song.artist);
  return title && artist ? artist + '\n' + title : null;
}

/** What is kept, without anything that is not a record (the store may hold what an older page left). */
function songLyricsStore(store) {
  if (!store || typeof store !== 'object' || Array.isArray(store)) return {};
  return Object.fromEntries(Object.entries(store).filter(([, entry]) => entry && typeof entry === 'object' &&
    typeof entry.text === 'string' && entry.text.trim() && Number.isFinite(entry.at)));
}

/** The store with `text` kept for `key` (blank text forgets it), newest first, at most 20 songs. */
function rememberSongLyrics(store, key, text, at) {
  const all = songLyricsStore(store);
  if (typeof key !== 'string' || !key) return all;
  if (typeof text === 'string' && text.trim()) all[key] = { text, at: Number.isFinite(at) ? at : 0 };
  else delete all[key];
  return Object.fromEntries(Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, SONG_LYRICS_KEEP));
}

/** The lyrics kept for `key`, or '' when there are none. */
function songLyrics(store, key) {
  const entry = typeof key === 'string' && key ? songLyricsStore(store)[key] : null;
  return entry ? entry.text : '';
}

/**
 * Whether lyrics restored from a draft belong to that draft's chart. A draft written since lyrics followed the
 * song says so (`lyricsOwned`); an older one (it may hold this song's chart with the previous song's lyrics) counts only when
 * the LRC's own title and artist name the chart's song. Without those tags it cannot be told, so not.
 */
function restoredLyricsOwned(draft, meta, song) {
  if (draft && typeof draft.lyricsOwned === 'boolean') return draft.lyricsOwned;
  const named = meta && typeof meta.ti === 'string' && typeof meta.ar === 'string' ? songLyricsKey({ title: meta.ti, artist: meta.ar }) : null;
  return !!named && named === songLyricsKey(song);
}

module.exports = {
  songLyricsKey, rememberSongLyrics, songLyrics, restoredLyricsOwned, SONG_LYRICS_KEEP,
  parseLRC, parsePlain, durationFromLyrics, lyricIssues, overlappingLines, lrclibGetURL, lrclibSearchURL, lrclibCandidates, pickLRCLIB, fromLRCLIB,
  LRCLIB_HEADERS, LRCLIB_MAX_REQUESTS, LRCLIB_PAUSE, LRCLIB_MAX_WAIT,
  lrclibTitleVariants, lrclibArtistVariants, matchLRCLIB, lrclibQueries, retryAfter, lookupLRCLIB,
};
