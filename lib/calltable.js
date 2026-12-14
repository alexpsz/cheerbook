'use strict'; // Use lyric-and-bracket tables to locate cues. Keep lyric text out of shared charts (§1).
const cheer = require('./cheer'),
  suggest = require('./suggest'),
  { memo, roundSeconds: ms } = cheer;
const BRACKETS = '（）()［］[]〔〕｛｝'; // Each opening bracket has its closing partner at the next index.
const {
    MAX_EVENTS,
    TEXT_LIMIT: { part: _part, ...LIMITS },
  } = cheer,
  LINE_LIMIT = 4000;
// Accept bracketed or space-delimited times, including full-width forms. Validate seconds separately.
const BRACKET_STAMP = /^[[［]\s*[0-9０-９]+\s*[:：]\s*[0-9０-９]+(?:\s*[.．:：]\s*[0-9０-９]*)?\s*[\]］]/u;
const BARE_STAMP = /^[0-9０-９]{1,3}[:：][0-9０-９]{2}(?:[.．][0-9０-９]+)?(?=\s)/u,
  STAMP_VALUE = /^\[?\s*(\d{1,3})\s*:\s*(\d{1,2})(?:\s*[.:]\s*(\d{1,3}))?\s*\]?$/u;
// Match input with key() normalization (NFKC, lowercase, no whitespace). These regexes never appear in the UI.
const SECTION_WORD =
  /(?:イントロ|[a-d]メロ|大サビ|落ちサビ|ラスサビ|サビ|間奏|アウトロ|ブリッジ|[1-3]番|[1-3]コーラス|intro|verse|pre-?chorus|chorus|bridge|interlude|outro|hook|前奏|间奏|尾奏|主歌|副歌|桥段|전주|간주|후렴|벌스|브릿지)/u
    .source;
const SECTION = new RegExp(`^${SECTION_WORD}.{0,3}$|^.{0,3}${SECTION_WORD}$`, 'u'); // Allow three characters either side, as in サビ前 or 2番サビ.
const ECHO =
  /^(?:一緒に|いっしょに|一緒に歌う|いっしょに歌う|いっしょにうたう|みんなで歌う|全員で歌う|合唱|歌う|歌詞コール|跟唱|一起唱|合唱部分|singalong|sing-along|echo|떼창|같이)$/u;
const NOTE =
  /ジャンプ|じゃんぷ|クラップ|手拍子|拍手|ケチャ|振りコピ|ふりこぴ|サイリウム|ペンライト|ペンラ|指差し|ヲタ芸|跳|举灯|挥手|挥灯|jump|clap|점프|박수/u;
const ALL_MEMBERS = /^(?:全員|みんな|all|全员|전원)$/u,
  PLACEHOLDER = /[○〇◯●◎]{1,4}|推しの?名前?|推し名|メンバー名|成员名|名前/u;
const NAME_TAIL = /(?:ちゃー*ん|くー*ん|さー*ん|さま|様|ー|〜|~|!|！|っ)+$/u,
  REPEAT = /^\s*[×xX✕]\s*(\d{1,3})(?!\d)/u;
const MAX_INPUT = 200000;
const { isString, finite, defaultLength, MIN_EVENT_LENGTH: MIN_LENGTH } = suggest;
const asList = value => (Array.isArray(value) ? value : []),
  key = text =>
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\u200B\uFEFF]+/gu, '');
const loose = normalized => normalized.replace(/[\p{P}\p{S}ー〜~]+/gu, ''),
  looseKey = text => loose(key(text));
const spellings = new WeakMap(),
  vocabularies = new WeakMap();
function spelling(entry) {
  const { name, id, text } = entry,
    saved = spellings.get(entry);
  if (saved && saved.name === name && saved.id === id && saved.text === text) return saved.keys;
  const keys = {
    entry,
    name: isString(name) ? key(name) : null,
    id: isString(id) ? key(id) : null,
    text: looseKey(text),
  };
  spellings.set(entry, { name, id, text, keys });
  return keys;
}
/** Reuse the index only while every name, id and chant stays in the same place. */ function vocabulary({
  library,
  entries,
  members,
}) {
  const roster = [],
    extra = asList(entries).filter(e => isString(e?.text) && isString(e.kind));
  for (const member of asList(members)) {
    if (!isString(member?.id) || !isString(member.name)) continue;
    const name = key(member.name);
    roster.push({ id: member.id, label: key(member.id), name, bare: name.replace(NAME_TAIL, '') });
  }
  const builtIn = suggest.libraryEntries(library),
    owner = Array.isArray(entries) ? entries : builtIn;
  const words = builtIn.concat(extra).map(spelling).reverse();
  let index = vocabularies.get(owner);
  if (index?.words.length !== words.length || words.some((item, i) => item !== index.words[i])) {
    const names = new Set(),
      labels = new Map(),
      chants = new Map();
    for (const { entry, name, id, text } of words) {
      // Reverse for first name or ID wins. Check chants last.
      names.add(name);
      labels.set(name, entry).set(id, entry);
      if (text) chants.set(text, entry);
    }
    index = { words, names, labels, chants };
    vocabularies.set(owner, index);
  }
  return {
    lookup: memo(k => index.labels.get(k) ?? index.chants.get(loose(k))),
    members: roster,
    named: k => index.names.has(k),
    standard: () => words.findLast(({ entry }) => entry.id === 'standard' && entry.scope !== 'artist')?.entry,
  };
}
function singersOf(label, members) {
  if (!members.length) return null;
  const ids = new Set();
  for (const part of label
    .split(/[・&＆,，、/／+＋]/u)
    .map(key)
    .filter(Boolean)) {
    if (ALL_MEMBERS.test(part)) return members.map(m => m.id);
    const member = members.find(m => m.name === part || m.label === part);
    if (!member) return null;
    ids.add(member.id);
  }
  return ids.size ? [...ids] : null;
}
function sectionLabel(content, context) {
  const k = key(content).replace(/[0-9]+$/u, '');
  return !(/mix/u.test(k) || NOTE.test(k) || ECHO.test(k)) && SECTION.test(k) && !context.named(k); // Read [間奏MIX] and [サビで跳] as placement cues.
}
/** What a cue's bracket text means. */ function classify(raw, context) {
  const k = key(raw),
    entry = context.lookup(k);
  if (entry) {
    const { start, end, ...cue } = suggest.mixEvent(entry, 0, 0);
    if (!cue.name) delete cue.name;
    if (suggest.hasNameSlot(entry)) cue.guess = 'needsMember';
    return cue;
  }
  const text = raw.replace(/[{}]/g, '$&$&'); // Escape literal braces to avoid accidental name slots (§5.1).
  if (k === 'mix') {
    const standard = context.standard();
    return { ...(standard ? classify(standard.text, context) : { kind: 'mix', text }), guess: 'standardMix' };
  }
  if (/mix$/u.test(k)) return { kind: 'mix', text, guess: 'unknownMix' };
  if (ECHO.test(k.replace(/する$/u, ''))) return { kind: 'call', echo: true };
  if (NOTE.test(k) || /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\uFE0F|\u200D|\s)+$/u.test(raw))
    return { kind: 'note', text, guess: 'note' };
  const bare = k.replace(NAME_TAIL, ''),
    member = context.members.find(m => m.name === k) || (bare && context.members.find(m => m.bare === bare));
  if (member) return { kind: 'call', text, members: [member.id] };
  return PLACEHOLDER.test(raw) ? { kind: 'call', text, guess: 'namePlaceholder' } : { kind: 'call', text };
}
/** Split out bracketed cues, remembering their positions in the remaining text. */ function scan(body, issue) {
  const cues = [],
    stack = [];
  let text = '',
    from = 0,
    open;
  for (let i = 0; i < body.length; i++) {
    // Delimiters and repeat marks use one code unit. Count lyrics after joining.
    const n = BRACKETS.indexOf(body[i]);
    if (n === -1) continue;
    if (n % 2 === 0) {
      if (!stack.length) open = i;
      stack.push(n + 1);
    } else if (!stack.length) issue('unmatchedClose');
    else if (n === stack.at(-1)) {
      stack.pop();
      if (stack.length) continue;
      text += body.slice(from, open);
      const raw = cheer.trimmed(body.slice(open + 1, i)),
        repeat = REPEAT.exec(body.slice(i + 1, i + 13));
      cues.push({ raw, at: text.length, repeat: repeat ? Number(repeat[1]) : undefined });
      i += repeat?.[0].length ?? 0;
      from = i + 1;
    }
  }
  if (stack.length) issue('unclosedBracket');
  text += body.slice(from);
  const lyric = []; // Walk the joined text once in code points. A cue inside a surrogate pair follows that character.
  let offset = 0,
    next = 0;
  for (const c of text) {
    while (cues[next]?.at <= offset) cues[next++].at = lyric.length;
    offset += c.length;
    if (c === '♪' || c === '♫') continue;
    if (!/[\s\u200B]/u.test(c)) lyric.push(c);
    else if (lyric.length && lyric.at(-1) !== ' ') lyric.push(' ');
  }
  if (lyric.at(-1) === ' ') lyric.pop();
  for (const cue of cues) cue.at = Math.min(cue.at, lyric.length);
  return { lyric: lyric.join(''), cues };
}
/** Use built-in and artist entries for MIX recognition, and members for singer names and name slots. */ function parse(
  text,
  options
) {
  const rows = [],
    issues = [];
  if (!isString(text)) return { rows, issues: [{ line: 0, code: 'empty' }] };
  if (text.length > MAX_INPUT) return { rows, issues: [{ line: 0, code: 'tooLarge', limit: MAX_INPUT }] };
  const context = vocabulary(options || {}),
    lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n|\u2028|\u2029/u);
  let section;
  lines.forEach((source, index) => {
    const line = index + 1,
      issue = (code, extra) => issues.push({ line, code, ...extra });
    let body = cheer.trimmed(source);
    if (!body) return;
    if (cheer.length(body) > LINE_LIMIT) return issue('lineTooLong');
    const comment = /^(?:[※＊*#]|\/\/)/u.exec(body);
    if (comment) return rows.push({ line, lyric: '', cues: [], comment: cheer.trimmed(body.slice(comment[0].length)) });
    const row = { line },
      stamp = BRACKET_STAMP.exec(body) || BARE_STAMP.exec(body);
    if (stamp) {
      const [, minutes, seconds, fraction = ''] = STAMP_VALUE.exec(stamp[0].normalize('NFKC')) ?? [];
      if (Number(seconds) < 60) row.time = ms(Number(minutes) * 60 + Number(seconds + '.' + fraction));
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
    const singer = /^([^:：（）()［］[\]「」]{1,40})[:：][\s\u3000]*/u.exec(body),
      singers = singer && singersOf(singer[1], context.members);
    if (singers) row.singers = singers;
    let { lyric, cues: found } = scan(singers ? body.slice(singer[0].length) : body, issue);
    if (!found.length && lyric && cheer.length(lyric) <= 24) {
      // A bare MIX name such as PPPH counts as a cue.
      const k = key(lyric),
        name = lyric.normalize('NFKC').replace(/\s*mix$/iu, '');
      if (context.named(k) || (!/\s/u.test(cheer.trimmed(name)) && /(?:^|[^a-z])mix$/u.test(k))) {
        found = [{ raw: lyric, at: 0 }];
        lyric = '';
      }
    }
    const length = cheer.length(lyric);
    Object.assign(row, { lyric, cues: [] });
    for (const { raw, at, repeat } of found) {
      if (!raw) {
        issue('emptyCue');
        continue;
      }
      const place = length === 0 ? 'alone' : at === 0 ? 'before' : at < length ? 'within' : 'after',
        cue = { raw, place, at, ...classify(raw, context) };
      if (repeat !== undefined) {
        cue.repeat = repeat;
        if (isString(cue.text) && cue.kind !== 'mix' && !cue.readings) cue.text += '×' + repeat; // Keep chant text so the reading word counts match.
      }
      const number = row.cues.length;
      if (cue.echo && !length) {
        issue('echoWithoutLyric', { cue: number });
        continue;
      }
      if (cue.guess) issue(cue.guess, { cue: number });
      if (isString(cue.text) && cheer.length(cue.text) > LIMITS[cue.kind])
        issue('tooLong', { cue: number, limit: LIMITS[cue.kind] });
      row.cues.push(cue);
    }
    if (lyric || row.cues.length || singers) rows.push(row);
  });
  if (!rows.some(row => row.cues.length || row.singers)) issues.push({ line: 0, code: 'noCues' });
  return { rows, issues };
}

// MARK: Matching table lines to timed lyrics
function profile(text) {
  // Count repeated pairs. A single character matches itself.
  const chars = [...text],
    grams = new Map(),
    total = chars.length > 1 ? chars.length - 1 : chars.length;
  for (let i = 0; i < total; i++) {
    const pair = chars[i] + (chars[i + 1] ?? '');
    grams.set(pair, (grams.get(pair) || 0) + 1);
  }
  return { grams, total };
}
function dice(a, b) {
  if (a.grams.size > b.grams.size) [a, b] = [b, a];
  let shared = 0;
  for (const [pair, n] of a.grams) shared += Math.min(n, b.grams.get(pair) ?? 0);
  return (2 * shared) / (a.total + b.total);
}
const MATCH_WINDOW = 12,
  MATCH_THRESHOLD = 0.6,
  FAR_THRESHOLD = 0.85;
const FAR_BUDGET = 20000,
  TOTAL_FAR_BUDGET = 1000000; // Per row, then for the whole table.
const LONG_GAP = 30,
  MAX_REPEAT = 16;
/** Take unused lines in order. Only build the distant index after a miss in the next twelve lines. */ function matchLines(
  rows,
  lyrics
) {
  const lines = asList(lyrics?.lines),
    keys = [],
    profiles = new Map(),
    misses = new Map();
  const normalize = memo(looseKey),
    signature = memo(profile, profiles),
    lyricKey = text => (isString(text) ? normalize(text) : '');
  const keyAt = i => (keys[i] ??= lyricKey(lines[i].text));
  let next = 0,
    spent = 0,
    distant;
  function farMatch(mine, from, row) {
    if (spent >= TOTAL_FAR_BUDGET || from >= lines.length) return -1;
    if (!distant) {
      lines.forEach((_, i) => {
        if (i >= from) (signature(keyAt(i)).lines ??= []).push(i);
      });
      distant = new Map();
      const sharing = memo(() => [], distant);
      const groups = [...profiles.values()].filter(group => group.lines); // Score the first remaining copy but count each occurrence.
      groups.sort((a, b) => b.lines.at(-1) - a.lines.at(-1));
      for (const group of groups) for (const gram of group.grams.keys()) sharing(gram).push(group);
    }
    const limit = spent + FAR_BUDGET; // Repeated choruses score once, but every remaining occurrence consumes search budget.
    let best = lines.length;
    for (const [gram, n] of mine.grams)
      for (const other of distant.get(gram) ?? []) {
        if (other.lines.at(-1) < from) break;
        const first = other.lines[0] < from ? suggest.firstAfter(other.lines, from - 1) : 0;
        spent += other.lines.length - first;
        if (spent > limit) {
          spent = limit + 1;
          return -1;
        }
        const i = other.lines[first],
          length = mine.total + other.total;
        if (i >= best || (2 * Math.min(mine.total, other.total)) / length < FAR_THRESHOLD) continue;
        if (other.row !== row) {
          other.row = row;
          other.shared = 0;
        }
        other.shared += Math.min(n, other.grams.get(gram));
        if ((2 * other.shared) / length >= FAR_THRESHOLD) best = i;
      }
    return best < lines.length ? best : -1;
  }
  return rows.map((row, index) => {
    const k = row.lyric ? normalize(row.lyric) : '';
    if (!k || next === lines.length) return -1;
    if (misses.has(k)) {
      spent += misses.get(k);
      return -1;
    } // At the same cursor a miss repeats exactly, including its cost to later searches.
    const before = spent;
    let best = -1,
      score = MATCH_THRESHOLD - 1e-9,
      mine;
    for (let i = next; i < lines.length && i < next + MATCH_WINDOW; i++) {
      const similarity = k === keyAt(i) ? 1 : dice((mine ??= profile(k)), signature(keyAt(i)));
      if (similarity <= score) continue;
      best = i;
      if (similarity === 1) break;
      score = similarity;
    }
    if (best < 0) best = farMatch(mine, next + MATCH_WINDOW, index);
    if (best < 0) misses.set(k, spent - before);
    else {
      next = best + 1;
      misses.clear();
    }
    return best;
  });
}

// MARK: Draft events
function wordClock({ line, start, end }, total, offset) {
  // Timed words end at integer character counts. Untimed words occupy space.
  const ends = [],
    timed = [];
  let size = 0;
  for (const word of asList(line?.words)) {
    const text = word.text;
    if (isString(text)) size += cheer.length(text.replace(/\s+/gu, ''));
    if (finite(word.start)) {
      ends.push(size);
      timed.push(word);
    }
  }
  return at => {
    const ratio = line && !total ? 0 : at / total,
      target = Math.round(ratio * size),
      i = suggest.firstAfter(ends, target - 1),
      word = timed[i];
    if (!word || Number.isNaN(target)) return start + (end - start) * ratio;
    return (ends[i] === target && finite(word.end) ? word.end : word.start) - offset;
  };
}
/** How many events a cue becomes: a repeated MIX is one per repeat, anything else one. */
const copiesOf = cue => (cue.kind === 'mix' && cue.repeat > 1 ? Math.min(cue.repeat, MAX_REPEAT) : 1);
const cueSpan = (cue, lengthOf, copies) => lengthOf(cue.kind, eventOf(cue)) * (copies ?? copiesOf(cue));
const copyJSON = value => JSON.parse(JSON.stringify(value));
function eventOf(cue) {
  const event = { kind: cue.kind };
  for (const field of ['text', 'echo', 'mixRef', 'name', 'members', 'readings'])
    if (cue[field] !== undefined)
      event[field] = cue[field] && typeof cue[field] === 'object' ? copyJSON(cue[field]) : cue[field];
  return event;
}
/** With only a line start, keep half the line free for an interlude. */
const interludeStart = row => (row.estimated ? row.start + (row.end - row.start) / 2 : row.end);
function standaloneTimes(rows, anchors, lengthOf) {
  const times = [];
  let previous = null,
    nextAnchor = 0;
  for (let row = 0; row < rows.length;) {
    if (anchors[row]) {
      previous = anchors[row++];
      continue;
    }
    if (rows[row].lyric) {
      row++;
      continue;
    }
    const group = [];
    let total = 0;
    while (row < rows.length && !anchors[row] && !rows[row].lyric) {
      const slots = (times[row] = []);
      rows[row++].cues.forEach((cue, index) => {
        if (cue.place !== 'alone') return;
        const copies = copiesOf(cue),
          duration = cueSpan(cue, lengthOf, copies);
        total += duration;
        group.push({ slots, index, duration, copies });
      });
    }
    nextAnchor = Math.max(nextAnchor, row);
    while (nextAnchor < rows.length && !anchors[nextAnchor]) nextAnchor++;
    const following = anchors[nextAnchor],
      after = !previous ? 0 : finite(previous.end) ? interludeStart(previous) : null;
    let cursor = previous && finite(previous.end) ? previous.end : null;
    if (following)
      cursor =
        previous && after !== null && following.start - after > LONG_GAP
          ? after
          : Math.max(after ?? following.start - total, following.start - total);
    if (cursor !== null)
      for (const { slots, index, duration, copies } of group) {
        slots[index] = [cursor, cursor + duration / copies];
        cursor += duration;
      }
  }
  return times;
}
function draft(table, options) {
  // Prefer table times. Echoes and parts span the line. Leave unknowns null for manual placement.
  const { lyrics, lengthOf = defaultLength } = options || {},
    rows = asList(table?.rows),
    lines = asList(lyrics?.lines),
    issues = [];
  const offset = lyrics && finite(lyrics.offset) ? lyrics.offset : 0,
    endOfLine = suggest.endOfLine(lyrics),
    matches = matchLines(rows, lyrics);
  const anchors = rows.map((row, index) => {
    // Where each row's lyric line is sung: { start, end|null, line|null, estimated }, or null.
    const at = matches[index],
      line = at >= 0 ? lines[at] : null;
    if (line) {
      const start = line.start - offset,
        end = Math.max(endOfLine(line, at), start + MIN_LENGTH);
      const estimated =
        !finite(line.end) && !(Array.isArray(line.words) && line.words.length && finite(line.words.at(-1).end));
      // A timestamp moves the whole matched line. Its original word times no longer apply.
      return finite(row.time)
        ? { start: row.time, end: row.time + (end - start), line: null, estimated }
        : { start, end, line, estimated };
    }
    if (!finite(row.time)) {
      // Report only rows with something to place. Bare lyrics supply context.
      if (row.lyric && lines.length && (row.cues.length || row.singers?.length))
        issues.push({ line: row.line, code: 'lyricNotFound' });
      return null;
    }
    if (row.lyric) return { start: row.time, end: null, line: null, estimated: true };
    const length = row.cues.reduce((sum, cue) => sum + (cue.place === 'alone' ? cueSpan(cue, lengthOf) : 0), 0); // Cues play in sequence from here.
    return { start: row.time, end: row.time + length, line: null, estimated: false };
  });
  const place = (event, start, end) => {
    const from = finite(start) ? ms(Math.max(0, start)) : NaN,
      to = finite(end) ? ms(end) : NaN,
      ok = finite(from) && finite(to) && to - from >= MIN_LENGTH - 1e-9;
    Object.assign(event, { start: ok ? from : null, end: ok ? to : null });
    return ok;
  };
  const standalone = standaloneTimes(rows, anchors, lengthOf);
  /** An event the reader would refuse stays unplaced: a name slot with no member, or text too long. */
  const blocked = ({ text, kind, members }) =>
    isString(text) && cheer.length(text) > LIMITS[kind]
      ? 'tooLong'
      : suggest.hasNameSlot(text) && !members?.length
        ? 'needsMember'
        : null;
  const items = [];
  let overflow = 0; // repeats not built because the table is already over MAX_EVENTS
  rows.forEach((row, rowIndex) => {
    const own = anchors[rowIndex];
    let cursor = own ? own.start : 0,
      wordTime;
    const total = cheer.length(row.lyric || ''),
      spans = own && finite(own.end) && own.end > own.start;
    function add(event, cue, [start, end, before] = [], reason) {
      const placed = place(event, start, end) || (before === true && place(event, 0, end)),
        item = { row: rowIndex, cue, event, placed };
      if (reason) item.reason = reason;
      else if (!placed && own) item.notBefore = own.start;
      items.push(item);
      return item;
    }
    const lineSpan = spans ? [own.start, own.end] : undefined;
    if (row.singers?.length) add({ kind: 'part', members: [...row.singers] }, -1, lineSpan);
    function interval(cue, index, length) {
      if (cue.place === 'alone') {
        if (!own) return standalone[rowIndex]?.[index];
        const start = cursor;
        cursor += length;
        return [start, cursor];
      }
      if (cue.echo) return lineSpan;
      if (own && cue.place === 'before') return [own.start - length, own.start, true];
      if (!spans) return;
      const start =
        cue.place !== 'after'
          ? (wordTime ??= wordClock(own, total, offset))(cue.at)
          : own.estimated
            ? Math.max(interludeStart(own), own.end - length)
            : own.end;
      return [start, start + length];
    }
    row.cues.forEach((cue, cueIndex) => {
      const event = eventOf(cue),
        length = lengthOf(cue.kind, event),
        reason = blocked(event);
      if (reason) issues.push({ line: row.line, code: reason, cue: cueIndex });
      const item = add(event, cueIndex, reason ? undefined : interval(cue, cueIndex, length), reason);
      if (cue.kind === 'mix' && !reason && cue.repeat > 1) {
        // "（MIX）×2": a MIX keeps its library words, so each repeat is an event of its own.
        const copies = copiesOf(cue);
        if (cue.repeat > MAX_REPEAT)
          issues.push({ line: row.line, code: 'repeatCapped', cue: cueIndex, limit: MAX_REPEAT });
        const before = own && cue.place === 'before' && item.placed; // The final repeat before a lyric ends at the row's start.
        const step = before && own.start >= copies * MIN_LENGTH ? Math.min(length, own.start / copies) : length;
        if (before) place(item.event, own.start - copies * step, own.start - (copies - 1) * step);
        let last = item,
          template;
        for (let k = 1; k < copies; k++) {
          if (items.length > MAX_EVENTS) {
            overflow += copies - k;
            break;
          } // Past the limit, count without allocating copies.
          const copy = { ...item, event: JSON.parse((template ??= JSON.stringify(item.event))), repeat: k + 1 };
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
const copyItem = item => ({ ...item, event: { ...item.event } });
/** Each run of unresolved cues shares a fixed gap, or advances up to the next known row start. */ function arrange(
  items,
  options
) {
  const { lengthOf = defaultLength, duration } = options || {},
    list = asList(items).map(copyItem),
    usable = list.filter(item => !item.reason);
  const limit = finite(duration) && duration > 0 ? duration : Infinity;
  let previousEnd = 0;
  for (let i = 0; i < usable.length;) {
    while (i < usable.length && usable[i].placed) previousEnd = Math.max(previousEnd, usable[i++].event.end);
    if (i === usable.length) break;
    let j = i + 1;
    while (j < usable.length && !usable[j].placed) j++;
    const next = j < usable.length ? usable[j].event.start : null,
      room = next === null ? 0 : next - previousEnd,
      upper = next === null ? Infinity : next;
    const nextBound = at => {
      while (at < j && !finite(usable[at].notBefore)) at++;
      return at;
    };
    let bound = nextBound(i),
      cursor = previousEnd;
    const shared = bound === j && room >= MIN_LENGTH * (j - i),
      slot = room / (j - i);
    for (let k = i; k < j; k++) {
      const item = usable[k],
        { event, notBefore } = item,
        length = Math.max(MIN_LENGTH, lengthOf(event.kind, event));
      if (bound === k) bound = nextBound(k + 1);
      const from = shared ? previousEnd + slot * (k - i) : ms(Math.max(0, cursor, finite(notBefore) ? notBefore : 0));
      const row = bound < j ? usable[bound].notBefore : null,
        nearer = row > from && row < upper,
        until = Math.min(nearer ? row : upper, limit);
      const share = shared
        ? slot
        : until === Infinity
          ? Infinity
          : Math.max(MIN_LENGTH, (until - from) / ((nearer ? bound : j) - k));
      const start = ms(Math.max(0, from)),
        end = ms(Math.min(from + Math.min(length, share), limit)),
        tooShort = end - start < MIN_LENGTH - 1e-9;
      Object.assign(event, tooShort ? { start: null, end: null } : { start, end });
      Object.assign(item, tooShort ? { placed: false, reason: 'noRoom' } : { placed: true, arranged: true });
      if (!shared && !tooShort) cursor = end;
    }
    previousEnd = Math.max(previousEnd, cursor);
    i = j;
  }
  return list;
}
/** Round once for preview and import. Shift negative starts to zero and enforce the five-second overrun limit. */
function finalize(items, options) {
  const { offset, songDuration } = options || {},
    shift = finite(offset) ? offset : 0,
    songEnd = finite(songDuration) ? songDuration + 5 : Infinity;
  return asList(items).map(item => {
    const next = copyItem(item);
    if (!next.placed || next.reason) return next;
    const start = ms(Math.max(0, next.event.start + shift));
    let end = ms(Math.max(next.event.end + shift, start + (next.event.end - next.event.start))); // Clamping to zero preserves the span.
    if (end - start < MIN_LENGTH - 1e-9) end = ms(start + MIN_LENGTH);
    if (end > songEnd) {
      delete next.arranged;
      return Object.assign(next, { placed: false, reason: 'pastEnd' });
    }
    Object.assign(next, { file: { start, end }, played: { start: ms(start - shift), end: ms(end - shift) } });
    if (next.event.start + shift < 0) next.shifted = true; // moved up to 0, not just rounded
    return next;
  });
}
/** The cheer events of finalized items, ready to add to a chart (file times). */
const events = items =>
  asList(items)
    .filter(item => item.placed && !item.reason && item.file)
    .map(item => Object.assign(copyJSON(item.event), { start: item.file.start, end: item.file.end }));
module.exports = {
  LIMITS,
  MAX_EVENTS,
  MATCH_THRESHOLD,
  parse,
  draft,
  arrange,
  finalize,
  events,
  matchLines,
  key,
  looseKey,
};
