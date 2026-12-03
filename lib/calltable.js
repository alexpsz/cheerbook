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
const BRACKET_STAMP = /^\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/u;
const BARE_STAMP = /^(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?(?=[\s\u3000])/u;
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
      const time = clock(stamp[1], stamp[2], stamp[3]);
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

/** Character bigrams of a loose key, for a similarity that tolerates small spelling changes. */
function bigrams(text) {
  const chars = points(text);
  if (chars.length < 2) return chars.length ? [chars[0]] : [];
  const out = [];
  for (let i = 0; i + 1 < chars.length; i += 1) out.push(chars[i] + chars[i + 1]);
  return out;
}

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const x = bigrams(a), y = bigrams(b);
  const counts = new Map();
  for (const gram of y) counts.set(gram, (counts.get(gram) || 0) + 1);
  let shared = 0;
  for (const gram of x) {
    const n = counts.get(gram) || 0;
    if (n) {
      shared += 1;
      counts.set(gram, n - 1);
    }
  }
  return (2 * shared) / (x.length + y.length);
}

const MATCH_WINDOW = 12;
const MATCH_THRESHOLD = 0.6;
const FAR_THRESHOLD = 0.85;
const LONG_GAP = 30;

/**
 * For each row, the index of the lyric line it matches, or -1. Rows are matched in order: each
 * looks at the next few unused lyric lines and takes the most similar one above the threshold,
 * so a repeated chorus line finds its own repeat. Rows without lyric text get -1.
 */
function matchLines(rows, lyrics) {
  const lines = lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : [];
  const keys = lines.map(line => (isString(line.text) ? looseKey(line.text) : ''));
  const sizes = keys.map(k => points(k).length);
  let next = 0;
  return rows.map(row => {
    const k = row.lyric ? looseKey(row.lyric) : '';
    if (!k) return -1;
    let best = -1, score = MATCH_THRESHOLD - 1e-9;
    for (let i = next; i < lines.length && i < next + MATCH_WINDOW; i += 1) {
      const s = similarity(k, keys[i]);
      if (s > score) {
        best = i;
        score = s;
        if (s === 1) break;
      }
    }
    // Nothing near: the table may have left out a verse ("※2番も同じ") or started mid-song, so
    // look further on, but only for a close match.
    if (best < 0) {
      const size = points(k).length;
      for (let i = next + MATCH_WINDOW; i < lines.length; i += 1) {
        // A close match has about the same length (Dice ≥ 0.85 needs it), so skip the rest cheaply.
        const other = sizes[i];
        if (Math.min(size, other) < FAR_THRESHOLD * Math.max(size, other) - 1) continue;
        if (similarity(k, keys[i]) >= FAR_THRESHOLD) {
          best = i;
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
    const length = row.cues.reduce((sum, cue) => sum + (cue.place === 'alone' ? lengthOf(cue.kind, eventOf(cue)) : 0), 0);
    return { start: row.time, end: row.time + length, line: null, estimated: false };
  });
  const place = (event, start, end) => {
    const from = finite(start) ? ms(Math.max(0, start)) : NaN, to = finite(end) ? ms(end) : NaN;
    const ok = finite(from) && finite(to) && to - from >= 0.05 - 1e-9;
    event.start = ok ? from : null;
    event.end = ok ? to : null;
    return ok;
  };

  // Cues on rows of their own between two placed rows share the gap, in order.
  const alone = new Map(); // "row:cue" → [start, end]
  for (let r = 0; r < rows.length; r += 1) {
    if (anchors[r] || rows[r].lyric) continue;
    const group = [];
    let next = r;
    for (; next < rows.length && !anchors[next] && !rows[next].lyric; next += 1) {
      rows[next].cues.forEach((cue, c) => {
        if (cue.place === 'alone') group.push({ id: next + ':' + c, length: lengthOf(cue.kind, eventOf(cue)) });
      });
    }
    let previous = null;
    for (let p = r - 1; p >= 0; p -= 1) if (anchors[p]) { previous = anchors[p]; break; }
    let following = null;
    for (let f = next; f < rows.length; f += 1) if (anchors[f]) { following = anchors[f]; break; }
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
      alone.set(item.id, cursor === null ? null : [cursor, cursor + item.length]);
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
  rows.forEach((row, rowIndex) => {
    const own = anchors[rowIndex];
    let cursor = own ? own.start : 0;
    const total = points(row.lyric || '').length;
    const spans = own && finite(own.end) && own.end > own.start;
    if (row.singers && row.singers.length) {
      const event = { kind: 'part', members: [...row.singers] };
      const placed = spans ? place(event, own.start, own.end) : place(event, NaN, NaN);
      items.push({ row: rowIndex, cue: -1, event, placed });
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
      items.push(reason ? { row: rowIndex, cue: cueIndex, event, placed, reason } : { row: rowIndex, cue: cueIndex, event, placed });
    });
  });
  const unplaced = items.filter(item => !item.placed && !item.reason).length;
  if (unplaced) issues.push({ line: 0, code: 'timeUnknown', count: unplaced });
  if (items.length > MAX_EVENTS) issues.push({ line: 0, code: 'tooManyEvents', limit: MAX_EVENTS });
  return { items, issues };
}

/**
 * Draft items with every event that has no time given a provisional one, so the whole table can be
 * imported and then checked by ear: in table order, the unplaced events between two placed ones
 * share that stretch evenly (each at most its own length, at least 0.05 s); after the last placed
 * one (or from 0 when there is none) they follow one another. Items left out for a `reason` stay
 * as they are. Returns new items; a provisional one has `arranged: true`. Times stay ≥ 0 and, with
 * `duration`, inside the song when there is room. With `songEnd` (the last playback time an event
 * may end at: the song's duration + 5 − the chart's offset), an event ending later is left out
 * with the reason 'pastEnd'.
 */
function arrange(items, options) {
  const { lengthOf = defaultLengthOf, duration, songEnd } = options || {};
  const list = (Array.isArray(items) ? items : []).map(item => ({ ...item, event: { ...item.event } }));
  const usable = list.filter(item => !item.reason);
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
    const lengths = run.map(item => Math.max(MIN_LENGTH, lengthOf(item.event.kind, item.event)));
    const nextStart = j < usable.length ? usable[j].event.start : null;
    const room = nextStart !== null ? nextStart - previousEnd : null;
    let cursor = previousEnd;
    run.forEach((item, k) => {
      let start, end;
      if (room !== null && room >= MIN_LENGTH * run.length) {
        const slot = room / run.length;
        start = previousEnd + slot * k;
        end = start + Math.min(lengths[k], slot);
      } else {
        start = cursor;
        end = start + lengths[k];
        cursor = end;
      }
      if (finite(duration) && end > duration && duration - lengths[k] >= 0) {
        start = Math.max(0, Math.min(start, duration - lengths[k]));
        end = start + lengths[k];
      }
      item.event.start = ms(Math.max(0, start));
      item.event.end = ms(Math.max(item.event.start + MIN_LENGTH, end));
      item.placed = true;
      item.arranged = true;
    });
    if (room === null || room < MIN_LENGTH * run.length) previousEnd = cursor;
    i = j;
  }
  // The reader refuses an event that ends past the song (spec §3.4: end ≤ duration + 5).
  if (finite(songEnd)) {
    for (const item of usable) {
      if (item.placed && item.event.end > songEnd + 1e-9) {
        item.placed = false;
        item.reason = 'pastEnd';
        delete item.arranged;
      }
    }
  }
  return list;
}

/**
 * The cheer events of draft items that have times, ready to add to a chart: draft times are
 * playback times, and a chart stores playback time + `chart.offset` (lib/editor.js), so pass the
 * chart's `offset`. A start the offset would put before 0 becomes 0.
 */
function events(items, options) {
  const { offset = 0 } = options || {};
  const shift = finite(offset) ? offset : 0;
  return (Array.isArray(items) ? items : []).filter(item => item.placed && !item.reason).map(item => {
    const event = JSON.parse(JSON.stringify(item.event));
    event.start = ms(Math.max(0, event.start + shift));
    event.end = ms(Math.max(event.start + MIN_LENGTH, event.end + shift));
    return event;
  });
}

module.exports = {
  LIMITS, MAX_EVENTS, MATCH_THRESHOLD,
  parse, draft, arrange, events, matchLines, similarity, key, looseKey,
};
