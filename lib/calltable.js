'use strict';
// Text call tables ("歌词＋括号 call") for the web editor's import dialog: the
// lyric-and-brackets sheets fans write for Japanese idol songs, e.g.
//
//   【イントロ】MIX
//   [00:12.30] 合成の歌詞（ハイ！）
//   （せーの）合成の歌詞 ○○ー！
//   合成の歌詞（一緒に）
//
// read into rows of lyric text and cues (what to shout, of which kind, where on the line), then
// into draft events. Times come only from a timestamp in the table or from timed lyrics the
// editor already has; whatever cannot be placed keeps `start: null` for the maker to tap in.
// The lyric text is used only to find the line; it never goes into a cheer file (spec §1).
//
// Pure module: no files, no DOM, no Node API. Messages are codes (`issues[].code`); the page
// words them in its own language.
//
// parse(text, { library?, entries?, members? }) → {
//   rows: [{ line, time?, section?, singers?, lyric, cues: [cue], comment? }],
//   issues: [{ line, code, cue?, limit? }],
// }
//   cue: { raw, place: 'before'|'within'|'after'|'alone', at, kind: 'mix'|'call'|'note',
//          text?, echo?, mixRef?, name?, members?, readings?, guess?, repeat? }
//   `at` counts code points of `lyric` before the cue; `guess` marks a reading worth a look
//   ('standardMix', 'unknownMix', 'namePlaceholder', 'needsMember', 'note'); `repeat` is a
//   "×N" written after the bracket (kept in the text of plain calls and notes).
// draft(table, { lyrics?, lengthOf? }) → { items: [{ row, cue, event, placed, reason? }], issues }
//   `event` has the cheer event fields with `start` / `end` numbers (seconds, chart time) or
//   null; `cue` is -1 for a member part made from a singer prefix. `reason` ('needsMember',
//   'tooLong') says why an event the reader would refuse was left unplaced.

const cheer = require('./cheer');
const suggest = require('./suggest');

const OPENERS = { '（': '）', '(': ')', '［': '］', '[': ']', '〔': '〕', '｛': '｝' };
const CLOSERS = new Set(Object.values(OPENERS));
const LIMITS = { mix: 120, call: 60, note: 60 };
const MAX_EVENTS = 2000;
const MIN_LENGTH = 0.05;
const LINE_LIMIT = 4000;

// A leading timestamp: [mm:ss], [mm:ss.xx] (LRC) or a bare m:ss / m:ss.xx followed by space.
// Matched loosely (full-width digits and marks, any number of digits) so that a malformed one is
// still taken off the line and reported, instead of being read as a cue; then read after NFKC.
const BRACKET_STAMP = /^[[［]\s*[0-9０-９]+\s*[:：]\s*[0-9０-９]+(?:\s*[.．:：]\s*[0-9０-９]*)?\s*[\]］]/u;
const BARE_STAMP = /^[0-9０-９]{1,3}[:：][0-9０-９]{2}(?:[.．][0-9０-９]+)?(?=\s)/u;
const STAMP_VALUE = /^\[?\s*(\d{1,3})\s*:\s*(\d{1,2})(?:\s*[.:]\s*(\d{1,3}))?\s*\]?$/u;
// Keyword patterns, matched against `key()` (NFKC, lower case, no white space). They are written as
// regular expressions: patterns that read a table, not words the page shows.
const SECTION_WORD = /(?:イントロ|[a-d]メロ|大サビ|落ちサビ|ラスサビ|サビ|間奏|アウトロ|ブリッジ|[1-3]番|[1-3]コーラス|intro|verse|pre-?chorus|chorus|bridge|interlude|outro|hook|前奏|间奏|尾奏|主歌|副歌|桥段|전주|간주|후렴|벌스|브릿지)/u.source;
// A section name alone, or with up to three characters before or after it ("サビ前", "2番サビ").
const SECTION = new RegExp(`^${SECTION_WORD}.{0,3}$|^.{0,3}${SECTION_WORD}$`, 'u');
const ECHO = /^(?:一緒に|いっしょに|一緒に歌う|いっしょに歌う|いっしょにうたう|みんなで歌う|全員で歌う|合唱|歌う|歌詞コール|跟唱|一起唱|合唱部分|singalong|sing-along|echo|떼창|같이)$/u;
const NOTE = /ジャンプ|じゃんぷ|クラップ|手拍子|拍手|ケチャ|振りコピ|ふりこぴ|サイリウム|ペンライト|ペンラ|指差し|ヲタ芸|跳|举灯|挥手|挥灯|jump|clap|점프|박수/u;
const ALL_MEMBERS = /^(?:全員|みんな|all|全员|전원)$/u;
const PLACEHOLDER = /[○〇◯●◎]{1,4}|推しの?名前?|推し名|メンバー名|成员名|名前/u;
const NAME_TAIL = /(?:ちゃー*ん|くー*ん|さー*ん|さま|様|ー|〜|~|!|！|っ)+$/u;
const REPEAT = /^\s*[×xX✕]\s*(\d{1,3})(?!\d)/u;
const MAX_INPUT = 200000;

const isString = value => typeof value === 'string';
const finite = value => typeof value === 'number' && Number.isFinite(value);
const points = text => [...text];
const ms = seconds => Math.round(seconds * 1000) / 1000;

/** A key for comparing short labels: NFKC, lower case, no white space. */
function key(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[\s\u200B\uFEFF]+/gu, '');
}

/** A key for comparing chant or lyric text: `key` without punctuation, symbols or long marks. */
function looseKey(text) {
  return key(text).replace(/[\p{P}\p{S}ー〜~]+/gu, '');
}

function clock(minutes, seconds, fraction) {
  if (Number(seconds) >= 60) return null;
  return Number(minutes) * 60 + Number(seconds) + (fraction === undefined ? 0 : Number(fraction) / 10 ** fraction.length);
}

/** Literal braces doubled so a table's text never reads as a name slot (spec §5.1). */
function escapeBraces(text) {
  return text.replace(/[{}]/g, brace => brace + brace);
}

/** Library entries with their comparison keys worked out once. */
function libraryList(library, entries) {
  const list = [...suggest.libraryEntries(library)];
  if (Array.isArray(entries)) list.push(...entries.filter(entry => entry && isString(entry.text) && isString(entry.kind)));
  return list.map(entry => ({
    entry,
    name: isString(entry.name) ? key(entry.name) : null,
    id: isString(entry.id) ? key(entry.id) : null,
    text: looseKey(entry.text),
  }));
}

function memberList(members) {
  return Array.isArray(members) ? members.filter(member => member && isString(member.id) && isString(member.name)) : [];
}

/** The member ids a singer label names (`A`, `A・B`, `全員`), or null when any part is unknown. */
function singersOf(label, members) {
  if (!members.length) return null;
  const parts = label.split(/[・&＆,，、/／+＋]/u).map(key).filter(Boolean);
  if (!parts.length) return null;
  const ids = [];
  for (const part of parts) {
    if (ALL_MEMBERS.test(part)) return members.map(member => member.id);
    const member = members.find(m => key(m.name) === part || key(m.id) === part);
    if (!member) return null;
    if (!ids.includes(member.id)) ids.push(member.id);
  }
  return ids;
}

function sectionLabel(content, context) {
  const k = key(content).replace(/[0-9]+$/u, '');
  // "[間奏MIX]", "[サビで跳]" are cues that name where they go, not section labels.
  if (/mix/u.test(k) || NOTE.test(k) || ECHO.test(k)) return false;
  if (context.entries.some(item => item.name === k)) return false;
  return SECTION.test(k);
}

/** What a cue's bracket text means. */
function classify(raw, context) {
  const { entries, members } = context;
  const k = key(raw), loose = looseKey(raw);
  const named = entries.find(item => item.name === k || item.id === k);
  const same = loose && entries.find(item => item.text === loose);
  const entry = (named || same || {}).entry;
  if (entry) {
    const event = suggest.mixEvent(entry, 0, 0);
    const cue = { kind: event.kind, text: event.text };
    for (const field of ['mixRef', 'name', 'readings']) if (event[field]) cue[field] = event[field];
    if (suggest.hasNameSlot(entry)) cue.guess = 'needsMember';
    return cue;
  }
  if (k === 'mix') {
    const standard = (entries.find(item => item.entry.id === 'standard' && item.entry.scope !== 'artist') || {}).entry;
    if (standard) return { ...classify(standard.text, context), guess: 'standardMix' };
    return { kind: 'mix', text: escapeBraces(raw), guess: 'standardMix' };
  }
  if (/mix$/u.test(k)) return { kind: 'mix', text: escapeBraces(raw), guess: 'unknownMix' };
  if (ECHO.test(k.replace(/する$/u, ''))) return { kind: 'call', echo: true };
  if (NOTE.test(k) || /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u200D|\s)+$/u.test(raw)) {
    return { kind: 'note', text: escapeBraces(raw), guess: 'note' };
  }
  const bare = k.replace(NAME_TAIL, '');
  const member = members.find(m => key(m.name) === k) || (bare && members.find(m => key(m.name).replace(NAME_TAIL, '') === bare));
  if (member) return { kind: 'call', text: escapeBraces(raw), members: [member.id] };
  if (PLACEHOLDER.test(raw)) return { kind: 'call', text: escapeBraces(raw), guess: 'namePlaceholder' };
  return { kind: 'call', text: escapeBraces(raw) };
}

/** A line split into lyric text and top-level bracket cues; problems go to `issue(code)`. */
function scan(body, issue) {
  const chars = points(body);
  let lyric = '';
  const cues = [];
  for (let i = 0; i < chars.length; i += 1) {
    const c = chars[i];
    if (CLOSERS.has(c)) {
      issue('unmatchedClose');
      lyric += c;
      continue;
    }
    if (!Object.hasOwn(OPENERS, c)) {
      lyric += c;
      continue;
    }
    const stack = [OPENERS[c]];
    let j = i + 1;
    for (; j < chars.length && stack.length; j += 1) {
      const d = chars[j];
      if (Object.hasOwn(OPENERS, d)) stack.push(OPENERS[d]);
      else if (d === stack[stack.length - 1]) stack.pop();
    }
    if (stack.length) {
      issue('unclosedBracket');
      lyric += chars.slice(i).join('');
      break;
    }
    const raw = chars.slice(i + 1, j - 1).join('');
    const found = { raw: cheer.trimmed(raw), at: points(lyric).length };
    const repeat = REPEAT.exec(chars.slice(j, j + 12).join(''));
    if (repeat) {
      found.repeat = Number(repeat[1]);
      j += points(repeat[0]).length;
    }
    cues.push(found);
    i = j - 1;
  }
  return { lyric, cues };
}

/** Lyric text tidied for matching and display: no ♪, runs of white space as one space, trimmed. */
function tidy(lyric, cues) {
  const chars = points(lyric);
  const kept = [];
  const map = []; // map[i] = index in `kept` of original position i
  for (let i = 0; i <= chars.length; i += 1) {
    map.push(kept.length);
    if (i === chars.length) break;
    const c = chars[i];
    if (c === '♪' || c === '♫') continue;
    if (/[\s\u200B\uFEFF]/u.test(c)) {
      if (!kept.length || kept[kept.length - 1] === ' ') continue;
      kept.push(' ');
      continue;
    }
    kept.push(c);
  }
  let start = 0, end = kept.length;
  while (start < end && kept[start] === ' ') start += 1;
  while (end > start && kept[end - 1] === ' ') end -= 1;
  const text = kept.slice(start, end).join('');
  for (const cue of cues) cue.at = Math.min(end - start, Math.max(0, map[cue.at] - start));
  return text;
}

function placeOf(at, length) {
  if (length === 0) return 'alone';
  if (at === 0) return 'before';
  return at >= length ? 'after' : 'within';
}

/**
 * Reads a call table. `library` is the built-in MIX library (spec/mix-library.json) and
 * `entries` extra MIX entries (an artist's, lib/mixes.js), so cues can carry the library text
 * and reference; `members` ({ id, name }) lets singer prefixes and name calls resolve.
 */
function parse(text, options) {
  const { library, entries, members } = options || {};
  const context = { entries: libraryList(library, entries), members: memberList(members) };
  const rows = [], issues = [];
  if (!isString(text)) return { rows, issues: [{ line: 0, code: 'empty' }] };
  if (text.length > MAX_INPUT) return { rows, issues: [{ line: 0, code: 'tooLarge', limit: MAX_INPUT }] };
  const lines = (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text).split(/\r\n|\r|\n|\u2028|\u2029/u);
  let section;
  lines.forEach((source, index) => {
    const line = index + 1;
    const issue = (code, extra) => issues.push({ line, code, ...extra });
    let body = cheer.trimmed(source);
    if (!body) return;
    if (points(body).length > LINE_LIMIT) {
      issue('lineTooLong');
      return;
    }
    if (/^(?:※|＊|\*|#|\/\/)/u.test(body)) {
      rows.push({ line, lyric: '', cues: [], comment: cheer.trimmed(body.replace(/^(?:※|＊|\*|#|\/\/)/u, '')) });
      return;
    }
    const row = { line };
    const stamp = BRACKET_STAMP.exec(body) || BARE_STAMP.exec(body);
    if (stamp) {
      const value = STAMP_VALUE.exec(stamp[0].normalize('NFKC'));
      const time = value ? clock(value[1], value[2], value[3]) : null;
      if (time !== null) row.time = ms(time);
      else issue('badTime');
      body = cheer.trimmed(body.slice(stamp[0].length));
    }
    // Section labels: 【…】 always; ［…］/[…] and ＜…＞ when the word is a section name.
    const label = /^【([^】]*)】/u.exec(body) || /^[［[＜<〈《]([^］\]＞>〉》]*)[］\]＞>〉》]/u.exec(body);
    if (label && (label[0].startsWith('【') || sectionLabel(label[1], context))) {
      section = cheer.trimmed(label[1]) || undefined;
      body = cheer.trimmed(body.slice(label[0].length));
      if (!body) return;
    }
    if (section) row.section = section;
    const singer = /^([^:：（）()［］[\]「」]{1,40})[:：][\s\u3000]*/u.exec(body);
    const singers = singer && singersOf(singer[1], context.members);
    if (singers) {
      row.singers = singers;
      body = body.slice(singer[0].length);
    }
    const scanned = scan(body, issue);
    let lyric = tidy(scanned.lyric, scanned.cues);
    let found = scanned.cues;
    // A line that is only a MIX name ("MIX", "スタンダードMIX", "PPPH") is a cue without brackets.
    if (!found.length && lyric && points(lyric).length <= 24) {
      const k = key(lyric);
      // "スタンダードMIX" or "MIX" alone, but not an ordinary word such as "Remix".
      const word = !/\s/u.test(cheer.trimmed(lyric.normalize('NFKC').replace(/\s*mix$/iu, '')));
      const known = (word && (k === 'mix' || /[^a-z]mix$/u.test(k))) || context.entries.some(item => item.name === k);
      if (known) {
        found = [{ raw: lyric, at: 0 }];
        lyric = '';
      }
    }
    const length = points(lyric).length;
    row.lyric = lyric;
    row.cues = [];
    for (const { raw, at, repeat } of found) {
      if (!raw) {
        issue('emptyCue');
        continue;
      }
      const cue = { raw, place: placeOf(at, length), at, ...classify(raw, context) };
      if (repeat !== undefined) {
        cue.repeat = repeat;
        // A library chant keeps its own text (its readings count its words).
        if (isString(cue.text) && cue.kind !== 'mix' && !cue.readings) cue.text += '×' + repeat;
      }
      const number = row.cues.length;
      if (cue.echo && !length) {
        issue('echoWithoutLyric', { cue: number });
        continue;
      }
      if (cue.guess) issue(cue.guess, { cue: number });
      if (isString(cue.text) && cheer.length(cue.text) > LIMITS[cue.kind]) issue('tooLong', { cue: number, limit: LIMITS[cue.kind] });
      row.cues.push(cue);
    }
    if (!row.lyric && !row.cues.length && !row.singers) return;
    rows.push(row);
  });
  if (!rows.some(row => row.cues.length || row.singers)) issues.push({ line: 0, code: 'noCues' });
  return { rows, issues };
}

// MARK: Matching table lines to timed lyrics

/** A loose key's character bigrams with their counts, worked out once per line. */
function profile(text) {
  const chars = points(text);
  const grams = new Map();
  if (chars.length === 1) grams.set(chars[0], 1);
  for (let i = 0; i + 1 < chars.length; i += 1) {
    const gram = chars[i] + chars[i + 1];
    grams.set(gram, (grams.get(gram) || 0) + 1);
  }
  return { text, grams, total: Math.max(0, chars.length - 1) || chars.length };
}

/** Dice similarity of two profiles (shared bigrams, counted with multiplicity). */
function dice(a, b) {
  if (!a.total || !b.total) return 0;
  if (a.text === b.text) return 1;
  const [small, large] = a.grams.size <= b.grams.size ? [a.grams, b.grams] : [b.grams, a.grams];
  let shared = 0;
  for (const [gram, n] of small) shared += Math.min(n, large.get(gram) || 0);
  return (2 * shared) / (a.total + b.total);
}

function similarity(a, b) {
  if (!a || !b) return 0;
  return dice(profile(a), profile(b));
}

const MATCH_WINDOW = 12;
const MATCH_THRESHOLD = 0.6;
const FAR_THRESHOLD = 0.85;
// Posting entries one row may visit when looking far ahead; a row over it stays unmatched (and is
// placed by order), so a long table against long lyrics cannot stall the page.
const FAR_BUDGET = 20000;
// And for all of them together: past it, lines not found nearby fall back to the table's order.
const TOTAL_FAR_BUDGET = 1000000;
const LONG_GAP = 30;
const MAX_REPEAT = 16;

/** The first index in a sorted posting list whose line is at or after `from`. */
function firstAtOrAfter(postings, from) {
  let low = 0, high = postings.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (postings[middle][0] < from) low = middle + 1; else high = middle;
  }
  return low;
}

/**
 * For each row, the index of the lyric line it matches, or -1. Rows are matched in order: each
 * looks at the next few unused lyric lines and takes the most similar one above the threshold,
 * so a repeated chorus line finds its own repeat. When none is near (the table left out a verse
 * or starts mid-song), the first close match further on is taken, found through a bigram index of
 * the lyrics within a fixed amount of work. Rows without lyric text get -1.
 */
function matchLines(rows, lyrics) {
  const lines = lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : [];
  const profiles = lines.map(line => profile(isString(line.text) ? looseKey(line.text) : ''));
  const index = new Map(); // bigram → [[line, count]…] in line order
  profiles.forEach((p, line) => {
    for (const [gram, n] of p.grams) {
      if (!index.has(gram)) index.set(gram, []);
      index.get(gram).push([line, n]);
    }
  });
  let next = 0, spent = 0;
  return rows.map(row => {
    const k = row.lyric ? looseKey(row.lyric) : '';
    if (!k) return -1;
    const mine = profile(k);
    let best = -1, score = MATCH_THRESHOLD - 1e-9;
    for (let i = next; i < lines.length && i < next + MATCH_WINDOW; i += 1) {
      const s = dice(mine, profiles[i]);
      if (s > score) {
        best = i;
        score = s;
        if (s === 1) break;
      }
    }
    if (best < 0 && spent < TOTAL_FAR_BUDGET) {
      const from = next + MATCH_WINDOW;
      const shared = new Map();
      let work = 0;
      search: for (const [gram, n] of mine.grams) {
        const postings = index.get(gram);
        if (!postings) continue;
        for (let j = firstAtOrAfter(postings, from); j < postings.length; j += 1) {
          spent += 1;
          if (++work > FAR_BUDGET) { shared.clear(); break search; }
          const [line, count] = postings[j];
          shared.set(line, (shared.get(line) || 0) + Math.min(n, count));
        }
      }
      for (const [line, common] of [...shared].sort((a, b) => a[0] - b[0])) {
        if ((2 * common) / (mine.total + profiles[line].total) >= FAR_THRESHOLD) {
          best = line;
          break;
        }
      }
    }
    if (best >= 0) next = best + 1;
    return best;
  });
}

// MARK: Draft events

function defaultLengthOf(kind) {
  return { mix: 4, part: 2, call: 1, note: 1 }[kind] ?? 1;
}

/** The time at code point `at` of a lyric line, from word timing when the words spell the line. */
function timeWithin(line, start, end, at, total, offset) {
  const ratio = total ? at / total : 0;
  if (Array.isArray(line.words) && line.words.length) {
    const sizes = line.words.map(word => (isString(word.text) ? points(word.text.replace(/\s+/gu, '')).length : 0));
    const target = Math.round(ratio * sizes.reduce((a, b) => a + b, 0));
    let count = 0;
    for (const [index, word] of line.words.entries()) {
      const n = sizes[index];
      if (count + n >= target && finite(word.start)) {
        const wordEnd = finite(word.end) ? word.end - offset : null;
        return count + n === target && wordEnd !== null ? wordEnd : word.start - offset;
      }
      count += n;
    }
  }
  return start + (end - start) * ratio;
}

/** How many events a cue becomes: a repeated MIX is one per repeat, anything else one. */
const copiesOf = cue => (cue.kind === 'mix' && cue.repeat > 1 ? Math.min(cue.repeat, MAX_REPEAT) : 1);

function eventOf(cue) {
  const event = { kind: cue.kind };
  for (const field of ['text', 'echo', 'mixRef', 'name', 'members', 'readings']) {
    if (cue[field] !== undefined) event[field] = cue[field] && typeof cue[field] === 'object' ? JSON.parse(JSON.stringify(cue[field])) : cue[field];
  }
  return event;
}

/** Whether a lyric line's end is a guess (no `end`, no timed last word). */
function estimatedEnd(line) {
  const words = Array.isArray(line.words) ? line.words : [];
  return !finite(line.end) && !(words.length && finite(words[words.length - 1].end));
}

/**
 * Draft events for a parsed table. With `lyrics` (the editor's lyric model, lib/lyrics.js) rows
 * are matched to timed lines and cues get estimated times: a cue before the lyric ends as the
 * line starts; one after it follows the line's end (or ends with it when that end is itself a
 * guess); one inside it sits at that point of the line (by word timing when there is some); an
 * echo and a singer's part span the line; cues on lines of their own are laid one after another
 * to end where the next placed line starts (after the last one when none follows; when the gap
 * is shorter than the cues they start at its beginning and run on into the next line). A table
 * timestamp wins over the lyrics for its row's start. Anything else keeps `start: null` and
 * `end: null`. `lengthOf(kind, event)` gives event lengths (default as the editor's).
 */
function draft(table, options) {
  const { lyrics, lengthOf = defaultLengthOf } = options || {};
  const rows = table && Array.isArray(table.rows) ? table.rows : [];
  const issues = [];
  const lines = lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : [];
  const offset = lyrics && finite(lyrics.offset) ? lyrics.offset : 0;
  const ends = lines.length ? suggest.lineEnds(lyrics) : [];
  const matches = matchLines(rows, lyrics);
  // Where each row's lyric line is sung: { start, end|null, line|null, estimated }, or null.
  const anchors = rows.map((row, index) => {
    const at = matches[index];
    const matched = at < 0 ? null : (() => {
      const start = lines[at].start - offset;
      return { start, end: Math.max(ends[at], start + 0.05), line: lines[at], estimated: estimatedEnd(lines[at]) };
    })();
    // Only a line that carries something to place is worth reporting; a bare lyric line is just context.
    const carries = row.cues.length || (row.singers && row.singers.length);
    if (row.lyric && carries && lines.length && !matched && !finite(row.time)) issues.push({ line: row.line, code: 'lyricNotFound' });
    if (!finite(row.time)) return matched;
    // A table timestamp marks the start of the row; keep the line's length from the lyrics.
    // The lyric file's word times belong to its own start, so a moved line is read evenly.
    if (matched) return { ...matched, start: row.time, end: row.time + (matched.end - matched.start), line: null };
    if (row.lyric) return { start: row.time, end: null, line: null, estimated: true };
    // A timestamped row of cues only: its cues follow one another from the time.
    const length = row.cues.reduce((sum, cue) => sum + (cue.place === 'alone' ? lengthOf(cue.kind, eventOf(cue)) * copiesOf(cue) : 0), 0);
    return { start: row.time, end: row.time + length, line: null, estimated: false };
  });
  const place = (event, start, end) => {
    const from = finite(start) ? ms(Math.max(0, start)) : NaN, to = finite(end) ? ms(end) : NaN;
    const ok = finite(from) && finite(to) && to - from >= 0.05 - 1e-9;
    event.start = ok ? from : null;
    event.end = ok ? to : null;
    return ok;
  };

  // The nearest placed row before and at-or-after each row, found in one pass each way (a long
  // table without times must not search the whole table again for every group).
  const before = new Array(rows.length).fill(null), atOrAfter = new Array(rows.length + 1).fill(null);
  for (let r = 1; r < rows.length; r += 1) before[r] = anchors[r - 1] || before[r - 1];
  for (let r = rows.length - 1; r >= 0; r -= 1) atOrAfter[r] = anchors[r] || atOrAfter[r + 1];

  // Cues on rows of their own between two placed rows share the gap, in order.
  const alone = new Map(); // "row:cue" → [start, end]
  for (let r = 0; r < rows.length; r += 1) {
    if (anchors[r] || rows[r].lyric) continue;
    const group = [];
    let next = r;
    for (; next < rows.length && !anchors[next] && !rows[next].lyric; next += 1) {
      rows[next].cues.forEach((cue, c) => {
        if (cue.place === 'alone') group.push({ id: next + ':' + c, length: lengthOf(cue.kind, eventOf(cue)) * copiesOf(cue), copies: copiesOf(cue) });
      });
    }
    const previous = before[r];
    const following = atOrAfter[next];
    const total = group.reduce((sum, item) => sum + item.length, 0);
    // A guessed line end (plain LRC runs a line on to the next) does not push the cues past the
    // gap: they may start from the middle of that line, as a cue after a line does.
    const after = !previous ? 0 : !finite(previous.end) ? null
      : previous.estimated ? previous.start + (previous.end - previous.start) / 2 : previous.end;
    let cursor = null;
    // A gap far longer than any interlude means the next placed row is not where these cues lead
    // (a later verse, a stray timestamp): they follow the previous line instead.
    if (following && after !== null && previous && following.start - after > LONG_GAP) cursor = after;
    else if (following) cursor = Math.max(after ?? following.start - total, following.start - total);
    else if (previous && finite(previous.end)) cursor = previous.end;
    for (const item of group) {
      const one = item.length / item.copies;
      alone.set(item.id, cursor === null ? null : [cursor, cursor + one]);
      if (cursor !== null) cursor += item.length;
    }
    r = next - 1;
  }

  // An event the reader would refuse stays unplaced: a name slot with no member, or text too long.
  const blocked = event => {
    if (isString(event.text) && cheer.length(event.text) > LIMITS[event.kind]) return 'tooLong';
    if (suggest.hasNameSlot(event.text) && !(event.members && event.members.length)) return 'needsMember';
    return null;
  };
  const items = [];
  let overflow = 0; // repeats not built because the table is already over MAX_EVENTS
  rows.forEach((row, rowIndex) => {
    const own = anchors[rowIndex];
    let cursor = own ? own.start : 0;
    const total = points(row.lyric || '').length;
    const spans = own && finite(own.end) && own.end > own.start;
    if (row.singers && row.singers.length) {
      const event = { kind: 'part', members: [...row.singers] };
      const placed = spans ? place(event, own.start, own.end) : place(event, NaN, NaN);
      const item = { row: rowIndex, cue: -1, event, placed };
      if (!placed && own) item.notBefore = own.start;
      items.push(item);
    }
    row.cues.forEach((cue, cueIndex) => {
      const event = eventOf(cue);
      const length = lengthOf(cue.kind, event);
      let placed = false;
      const reason = blocked(event);
      if (reason) {
        placed = place(event, NaN, NaN);
        issues.push({ line: row.line, code: reason, cue: cueIndex });
      } else if (cue.place === 'alone') {
        const slot = own ? [cursor, cursor + length] : alone.get(rowIndex + ':' + cueIndex);
        if (own) cursor += length;
        placed = slot ? place(event, slot[0], slot[1]) : place(event, NaN, NaN);
      } else if (cue.echo) {
        placed = spans ? place(event, own.start, own.end) : place(event, NaN, NaN);
      } else if (!own) {
        placed = place(event, NaN, NaN);
      } else if (cue.place === 'before') {
        placed = place(event, own.start - length, own.start);
        if (!placed) placed = place(event, 0, own.start);
      } else if (!spans) {
        placed = place(event, NaN, NaN);
      } else if (cue.place === 'after') {
        const start = own.estimated ? Math.max(own.start + (own.end - own.start) / 2, own.end - length) : own.end;
        placed = place(event, start, start + length);
      } else {
        const at = own.line ? timeWithin(own.line, own.start, own.end, cue.at, total, offset) : own.start + (own.end - own.start) * (cue.at / total);
        placed = place(event, at, at + length);
      }
      const item = reason ? { row: rowIndex, cue: cueIndex, event, placed, reason } : { row: rowIndex, cue: cueIndex, event, placed };
      // Not placed, but the row has a known start: whatever time it gets later is not before it.
      if (!placed && !reason && own) item.notBefore = own.start;
      items.push(item);
      // "（MIX）×2": a MIX keeps its library words, so each repeat is an event of its own.
      if (cue.kind === 'mix' && !reason && cue.repeat > 1) {
        const copies = Math.min(cue.repeat, MAX_REPEAT);
        if (cue.repeat > MAX_REPEAT) issues.push({ line: row.line, code: 'repeatCapped', cue: cueIndex, limit: MAX_REPEAT });
        // Before the lyric, the repeats run up to the row's start: the last one ends where it begins.
        let step = length;
        if (own && cue.place === 'before' && item.placed) {
          step = own.start >= copies * MIN_LENGTH ? Math.min(length, own.start / copies) : length;
          place(item.event, own.start - copies * step, own.start - (copies - 1) * step);
        }
        let last = item;
        for (let k = 1; k < copies; k += 1) {
          // Already over the limit: the rest only add to the count (no copies to build and show).
          if (items.length > MAX_EVENTS) { overflow += copies - k; break; }
          const copy = { ...item, event: JSON.parse(JSON.stringify(item.event)), repeat: k + 1 };
          if (last.placed) copy.placed = place(copy.event, last.event.end, last.event.end + step);
          items.push(copy);
          last = copy;
        }
        if (own && cue.place === 'alone' && last.placed) cursor = last.event.end;
      }
    });
  });
  const unplaced = items.filter(item => !item.placed && !item.reason).length;
  if (unplaced) issues.push({ line: 0, code: 'timeUnknown', count: unplaced });
  if (items.length > MAX_EVENTS) issues.push({ line: 0, code: 'tooManyEvents', limit: MAX_EVENTS });
  return { items, issues, overflow };
}

/**
 * Draft items with every event that has no time given a provisional one, so the whole table can be
 * imported and then checked by ear: in table order, the unplaced events between two placed ones
 * share that stretch evenly (each at most its own length, at least 0.05 s); after the last placed
 * one (or from 0 when there is none) they follow one another. An item's `notBefore` (its row's
 * own start) is respected. With `duration`, events that run past the song's end are shortened to
 * fit, and one with no room even for 0.05 s is left out with the reason 'noRoom'. Items left out
 * for a `reason` stay as they are. Returns new items; a provisional one has `arranged: true`.
 */
function arrange(items, options) {
  const { lengthOf = defaultLengthOf, duration } = options || {};
  const list = (Array.isArray(items) ? items : []).map(item => ({ ...item, event: { ...item.event } }));
  const usable = list.filter(item => !item.reason);
  const limit = finite(duration) && duration > 0 ? duration : Infinity;
  let previousEnd = 0;
  for (let i = 0; i < usable.length;) {
    if (usable[i].placed) {
      previousEnd = Math.max(previousEnd, usable[i].event.end);
      i += 1;
      continue;
    }
    let j = i;
    while (j < usable.length && !usable[j].placed) j += 1;
    const run = usable.slice(i, j);
    const nextStart = j < usable.length ? usable[j].event.start : null;
    const room = nextStart !== null ? nextStart - previousEnd : null;
    const shared = room !== null && room >= MIN_LENGTH * run.length && !run.some(item => finite(item.notBefore));
    // For each item, the next one in the run with a known lower bound (its row's start).
    const bounded = new Array(run.length).fill(-1);
    for (let k = run.length - 2; k >= 0; k -= 1) bounded[k] = finite(run[k + 1].notBefore) ? k + 1 : bounded[k + 1];
    let cursor = previousEnd;
    run.forEach((item, k) => {
      const length = Math.max(MIN_LENGTH, lengthOf(item.event.kind, item.event));
      let start, end;
      if (shared) {
        const slot = room / run.length;
        start = previousEnd + slot * k;
        end = start + Math.min(length, slot);
      } else {
        start = ms(Math.max(0, cursor, finite(item.notBefore) ? item.notBefore : -Infinity));
        // Up to the next known start (a later row's, or the next placed event) or the song's end,
        // shared by the items still to go before it, each at most its own length.
        let upper = nextStart !== null ? nextStart : Infinity, until = run.length;
        const q = bounded[k];
        if (q >= 0 && run[q].notBefore > start && run[q].notBefore < upper) { upper = run[q].notBefore; until = q; }
        const bound = Math.min(upper, limit);
        const share = bound === Infinity ? Infinity : (bound - start) / (until - k);
        end = start + Math.min(length, Math.max(MIN_LENGTH, share));
      }
      start = ms(Math.max(0, start));
      end = ms(Math.min(end, limit));
      if (end - start < MIN_LENGTH - 1e-9) {
        item.placed = false;
        item.reason = 'noRoom';
        item.event.start = null;
        item.event.end = null;
        return;
      }
      item.event.start = start;
      item.event.end = end;
      item.placed = true;
      item.arranged = true;
      if (!shared) cursor = end;
    });
    if (!shared) previousEnd = Math.max(previousEnd, cursor);
    i = j;
  }
  return list;
}

/**
 * The items with the times they will be written with, worked out once so the preview and the
 * import agree: a chart stores playback time + `offset` (lib/editor.js), rounded to milliseconds
 * as here; a start the offset would put before 0 becomes 0, keeping the length (`shifted: true` marks such an item,
 * whose playback time `played` differs from its draft time). An event that would end after
 * `songDuration` + 5, the reader's limit, is left out with the reason 'pastEnd'. Each kept item
 * gets `file: { start, end }` (file times) and `played: { start, end }` (playback times).
 */
function finalize(items, options) {
  const { offset = 0, songDuration } = options || {};
  const shift = finite(offset) ? offset : 0;
  const songEnd = finite(songDuration) ? songDuration + 5 : Infinity;
  return (Array.isArray(items) ? items : []).map(item => {
    const next = { ...item, event: { ...item.event } };
    if (!next.placed || next.reason) return next;
    const start = ms(Math.max(0, next.event.start + shift));
    // A start moved up to 0 keeps the event's length.
    let end = ms(Math.max(next.event.end + shift, start + (next.event.end - next.event.start)));
    if (end - start < MIN_LENGTH - 1e-9) end = ms(start + MIN_LENGTH);
    if (end > songEnd) {
      next.placed = false;
      next.reason = 'pastEnd';
      delete next.arranged;
      return next;
    }
    next.file = { start, end };
    next.played = { start: ms(start - shift), end: ms(end - shift) };
    if (next.event.start + shift < 0) next.shifted = true; // moved up to 0, not just rounded
    return next;
  });
}

/** The cheer events of finalized items, ready to add to a chart (file times). */
function events(items) {
  return (Array.isArray(items) ? items : []).filter(item => item.placed && !item.reason && item.file).map(item => {
    const event = JSON.parse(JSON.stringify(item.event));
    event.start = item.file.start;
    event.end = item.file.end;
    return event;
  });
}

module.exports = {
  LIMITS, MAX_EVENTS, MATCH_THRESHOLD,
  parse, draft, arrange, finalize, events, matchLines, similarity, key, looseKey,
};
