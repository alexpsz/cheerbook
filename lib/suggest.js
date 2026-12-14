'use strict'; // Grids and gaps use playback seconds. Add chart.offset for file time or lyrics.offset for lyric time.
const cheer = require('./cheer'),
  { memo, isString } = cheer;
const BEATS_PER_BAR = 4,
  { MIN_EVENT_LENGTH } = cheer;
const LINE_LEAD = 0.3; // The editor assigns an event to the lyric line starting up to this many seconds later.
const MINIMUM_BARS = 2,
  MINIMUM_SECONDS = 6; // Leave gaps under two bars alone, or under six seconds without a grid.
// Cap a stretched final word using the median sung speed. Very slow timing is only an estimate.
const SUNG_TAIL_FLOOR = 0.8,
  SUNG_TAIL_FACTOR = 2.5,
  SLOWEST_CHARACTER = 0.6,
  MAX_STEP_BEATS = 512;
const defaultLength = kind => ({ mix: 4, part: 2, call: 1, note: 1 })[kind] ?? 1;
/** Runs of library MIX tried for each gap, in conventional order (ids of spec/mix-library.json). */
const RUNS = [
  ['oborozuki'],
  ['chaos'],
  ['gachikoi'],
  ['ainu-wisupe'],
  ['ainu'],
  ['spanish'],
  ['standard'],
  ['japanese'],
  ['standard', 'japanese'],
  ['standard', 'encho'],
  ['japanese', 'ainu'],
  ['standard', 'japanese', 'ainu'],
  ['hiroba'],
  ['hiroba', 'standard'],
  ['japanese-double'],
  ['koizora'],
  ['cheruga'], // Try omitted runs as singles first. Append to retain priority.
  ['tigerfire'],
  ['torahi'],
  ['standard-double'],
  ['ainu-japanese-kahen'],
  ['japa-sanbai-kahen'],
];
const GAP_TITLES = { intro: '前奏', interlude: '间奏', chorusLead: '副歌前连接段', outro: '尾奏' };
const CONFIDENCE_TITLES = { high: '把握高', medium: '把握中', gapOnly: '只标空位' };
const POSITION_TITLES = {
  intro: '前奏',
  afterMix: '接在 MIX 后',
  interlude: '间奏',
  chorusLead: '副歌前',
  outro: '尾奏',
  verse: '有人唱时',
};
const finite = Number.isFinite;
const round = value => (value < 0 ? -Math.round(-value) : Math.round(value)); // Round ties away from zero, even for negative offsets.
const sum = (values, pick = value => value) => values.reduce((total, value) => total + pick(value), 0);
const validIndex = (list, index) => Number.isInteger(index) && index >= 0 && index < list.length;
const offsetOf = chart => (finite(chart.offset) ? chart.offset : 0),
  barOf = grid => grid.beat * BEATS_PER_BAR;
/** Plain data copied deeply; keys holding `undefined` are dropped. */
function clone(value) {
  return value && typeof value === 'object' ? mapChildren(value, clone) : value;
}
function mapChildren(value, copy) {
  if (Array.isArray(value)) return value.map(copy);
  const out = {};
  for (const key of Object.keys(value)) {
    const child = value[key];
    if (child === undefined) continue;
    if (key === '__proto__')
      Object.defineProperty(out, key, { value: copy(child), enumerable: true, writable: true, configurable: true });
    else out[key] = copy(child);
  }
  return out;
}
function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b),
    middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[middle - 1] + sorted[middle]) / 2 : sorted[middle];
}
/** "2:05": whole minutes and seconds of a time; negative or non-finite times read as 0:00. */ function clock(seconds) {
  const whole = finite(seconds) ? Math.max(0, Math.trunc(seconds)) : 0;
  return `${Math.trunc(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
/** 4/4 grid in playback seconds. Source affects confidence, never the spacing. */
const makeGrid = (beat, anchor, source) => ({ beat, anchor, source, bar: beat * BEATS_PER_BAR, bpm: 60 / beat }),
  GRID_BPM = { min: 40, max: 320 };
/** The anchor is a bar line within the recording, even when there is a free-time intro. */ function gridFromBPM(
  bpm,
  anchor,
  duration
) {
  if (!finite(bpm) || bpm < GRID_BPM.min || bpm > GRID_BPM.max) return null;
  return !finite(anchor) || anchor < 0 || (finite(duration) && anchor > duration)
    ? null
    : makeGrid(60 / bpm, anchor, 'manual');
}
/** Compare in units of the grid so round-off at an exact beat or bar still lands on it. */
const nextOnGrid = (anchor, time, step) => anchor + Math.ceil((time - anchor) / step - 1e-6) * step;
const barLine = (grid, time) => nextOnGrid(grid.anchor, time, barOf(grid)),
  nextBeat = (grid, time) => nextOnGrid(grid.anchor, time, grid.beat);
/** Fit against beat numbers relative to the first tap. The slope gives the period, the intercept a bar line. */ function fitLine(
  times,
  step,
  minimum
) {
  if (times.length < minimum) return null;
  const first = times[0],
    indexed = times
      .map(t => ({ k: round((t - first) / step), t }))
      .filter(({ k, t }) => Math.abs(t - first - k * step) < step * 0.35);
  const n = indexed.length;
  if (n < minimum) return null;
  const meanK = sum(indexed, item => item.k) / n,
    meanT = sum(indexed, item => item.t) / n;
  const spread = sum(indexed, item => (item.k - meanK) * (item.k - meanK));
  if (!(spread > 0)) return null;
  const beat = sum(indexed, item => (item.k - meanK) * (item.t - meanT)) / spread;
  return beat >= 60 / 250 && beat <= 60 / 50 ? makeGrid(beat, meanT - beat * meanK, 'taps') : null;
}
const orderedTaps = times => (Array.isArray(times) ? times.filter(finite).sort((a, b) => a - b) : []);
const intervals = times => times.slice(1).map((time, i) => time - times[i]);
/** Ignore double taps less than half a typical interval after the last kept tap. */ function gridFromTaps(times) {
  const sorted = orderedTaps(times);
  if (sorted.length < 5) return null;
  const rough = median(intervals(sorted));
  if (!(rough > 0)) return null;
  const kept = [];
  for (const tap of sorted) if (!kept.length || tap - kept.at(-1) >= rough * 0.5) kept.push(tap);
  return fitLine(kept, rough, 5);
}
/** Without a grid, fold the median word interval into 70–190 BPM before fitting. */ function gridFromWordPresses(
  presses
) {
  const times = orderedTaps(presses);
  if (times.length < 3) return null;
  let beat = median(intervals(times).filter(gap => gap > 0.05));
  if (!finite(beat)) return null;
  while (beat > 60 / 70) beat /= 2;
  while (beat < 60 / 190) beat *= 2;
  return fitLine(times, beat, 3);
}
/** Word offsets in [start, end), spread over available beats or evenly in time if there are too few. */
function autoSteps(count, start, end, grid) {
  if (!(count > 0) || !(end > start)) return [];
  const offsets = new Array(Math.floor(count));
  if (grid) {
    const beats = [];
    for (let beat = nextBeat(grid, start); beat < end - 1e-6 && beats.length < MAX_STEP_BEATS; beat += grid.beat)
      beats.push(beat);
    if (beats.length >= count) {
      for (let i = 0; i < offsets.length; i++) offsets[i] = beats[Math.floor((i * beats.length) / count)] - start;
      if (offsets.every((offset, i) => !i || offsets[i - 1] < offset))
        return offsets.map(offset => Math.max(0, offset));
    }
  }
  const share = (end - start) / count;
  for (let i = 0; i < offsets.length; i++) offsets[i] = i * share;
  return offsets;
}
const wordCount = text => cheer.wordCount(isString(text) ? text : '');
function effectiveSteps(event, count = wordCount(event.text)) {
  const { steps } = event;
  return Array.isArray(steps) && steps.length === count ? [...steps] : autoSteps(count, event.start, event.end, null);
}
/** Both displays light the last word reached, or none before the first step. */ function activeWord(
  steps,
  start,
  time
) {
  for (let i = steps.length - 1; i >= 0; i--) if (start + steps[i] <= time + 1e-6) return i;
  return null;
}
const entriesOf = memo(library => cheer.mixLibrary.inspectLibrary(library), new WeakMap());
/** Valid entries in file order. The cache assumes the library stays unchanged after first use. */
const libraryEntries = library => (library && typeof library === 'object' ? entriesOf(library) : []);
const entryById = (library, id) => libraryEntries(library).find(entry => entry.id === id) || null;
const mixEntry = (library, mixRef) =>
  isString(mixRef) && mixRef.startsWith('tradition:') ? entryById(library, mixRef.slice('tradition:'.length)) : null;
function hasNameSlot(textOrEntry) {
  const text = isString(textOrEntry) ? textOrEntry : textOrEntry && textOrEntry.text;
  return isString(text) && text.includes('{') && !!cheer.parseSlots(text)?.some(token => Object.hasOwn(token, 'name'));
}
/** Place a library entry in chart time. Callers supply steps. Only traditional MIXes use mixRef. */
function mixEvent(entry, start, end, member) {
  const event = { start: Math.max(0, start), end, kind: entry.kind, text: entry.text };
  if (isString(member) && hasNameSlot(entry.text)) event.members = [member];
  if (entry.scope === 'artist') event.name = entry.name;
  else if (entry.kind === 'mix') event.mixRef = 'tradition:' + entry.id;
  if (entry.readings && typeof entry.readings === 'object') {
    event.readings = {};
    for (const key of ['kana', 'romaji'])
      if (Array.isArray(entry.readings[key])) event.readings[key] = [...entry.readings[key]];
  }
  return event;
}
const linesOf = lyrics => (lyrics && Array.isArray(lyrics.lines) ? lyrics.lines : []),
  lyricOffset = lyrics => (lyrics && finite(lyrics.offset) ? lyrics.offset : 0);
const isSung = line => isString(line.text) && !cheer.isBlank(line.text) && line.text !== '♪',
  characters = word => (isString(word.text) ? cheer.length(word.text) : 0);
const wordLength = word => (finite(word.end) && finite(word.start) ? word.end - word.start : NaN);
const sameWord = (a, b) => a.start === b.start && a.end === b.end && a.text === b.text;
/** A held final word can run into the interlude. Estimate its end from other words on the line. */ function sungEnd(
  words,
  needTrust
) {
  let last = null;
  for (const word of words) if (word && (last === null || word.start > last.start)) last = word;
  if (!last || !finite(last.start)) return null;
  const duration = wordLength(last),
    length = finite(duration) ? Math.max(0, duration) : 0;
  // The cap cannot shorten a word at or below its floor. Only MIX placement also needs a trust decision.
  if (!needTrust && length <= SUNG_TAIL_FLOOR) return { end: last.start + length };
  const speeds = words
    .filter(
      word => word && !sameWord(word, last) && characters(word) > 0 && finite(wordLength(word)) && wordLength(word) > 0
    )
    .map(word => wordLength(word) / characters(word));
  const perCharacter = median(speeds);
  if (perCharacter === null) return { end: last.start + length, trusted: words.length === 1 };
  if (perCharacter > SLOWEST_CHARACTER) return { end: last.start + length, trusted: false };
  const held = Math.max(1, characters(last)) * perCharacter * SUNG_TAIL_FACTOR;
  return { end: last.start + Math.min(length, Math.max(SUNG_TAIL_FLOOR, held)), trusted: true };
}
function measureLine(lyrics, withSpan) {
  const lines = linesOf(lyrics),
    offset = lyricOffset(lyrics);
  return (line, index) => {
    const start = line.start - offset,
      next = index + 1 < lines.length ? lines[index + 1].start - offset : null;
    const words = Array.isArray(line.words) ? sungEnd(line.words, withSpan) : null;
    const given = finite(line.end) ? line.end - line.start : 0,
      length = given > 0 ? given : next === null ? 4.8 : 8;
    const end = Math.max(start, Math.min(words ? words.end - offset : start + length, next ?? Infinity));
    if (!withSpan) return end;
    return isSung(line) ? { start, end, estimated: words?.trusted !== true, text: line.text } : null;
  };
}
/** End of every line, including blanks. Without a known end, allow 8 s (4.8 s for the final line). */
const endOfLine = lyrics => measureLine(lyrics, false),
  lineEnds = lyrics => linesOf(lyrics).map(endOfLine(lyrics));
const sungSpans = lyrics => linesOf(lyrics).map(measureLine(lyrics, true)).filter(Boolean);
/** Only a trusted word-timed end (estimated: false) may move a MIX start. */
const spans = lyrics => sungSpans(lyrics).map(({ start, end, estimated }) => ({ start, end, estimated }));
/** Unvoiced spans in playback time. With a grid only whole bars from the next bar line count. */ function gaps(
  lyrics,
  duration,
  grid
) {
  const sung = sungSpans(lyrics);
  if (!sung.length || !(duration > 0)) return [];
  const keys = sung.map(span => cheer.normalizedName(span.text)),
    seen = new Set(),
    repeated = new Set(),
    result = [];
  for (const key of keys) if (key) (seen.has(key) ? repeated : seen).add(key);
  for (let i = 0; i <= sung.length; i++) {
    const start = i ? sung[i - 1].end : 0,
      end = i < sung.length ? sung[i].start : duration;
    if (!(end > start)) continue;
    const barStart = grid && barLine(grid, start),
      bars = grid && Math.floor((end - barStart) / barOf(grid) + 1e-6);
    if (!(grid ? bars >= MINIMUM_BARS : end - start >= MINIMUM_SECONDS)) continue;
    const kind = !i
      ? 'intro'
      : i === sung.length
        ? 'outro'
        : repeated.has(keys[i]) && !repeated.has(keys[i - 1])
          ? 'chorusLead'
          : 'interlude';
    result.push({ kind, title: GAP_TITLES[kind], start, end, ...(grid && { barStart, bars }) });
  }
  return result;
}
/** Runs are eligible by position and members. Rank them again only when the number of bars changes. */
function runsFor(kind, hasMembers, library, extra) {
  const entries = libraryEntries(library),
    named = new Set(RUNS.flat());
  const singles = [...extra, ...entries.filter(entry => !named.has(entry.id))].filter(entry =>
    entry.positions.includes(kind)
  );
  const groups = RUNS.map(ids => ids.map(id => entries.find(entry => entry.id === id)));
  const ready = [...singles.map(entry => [entry]), ...groups].flatMap(run => {
    if (run.some(entry => !entry || (!hasMembers && hasNameSlot(entry)))) return [];
    const suits = run[0].positions.includes(kind);
    return [
      {
        run,
        suits,
        own: suits && run[0].scope === 'artist',
        low: sum(run, e => e.bars[0]),
        high: sum(run, e => e.bars[1]),
      },
    ];
  });
  return bars => {
    const fill = item => Math.min(item.high, bars) / bars;
    return ready
      .filter(item => !(item.low > bars))
      .sort(
        (a, b) =>
          b.own - a.own ||
          (bars <= b.high) - (bars <= a.high) ||
          b.suits - a.suits ||
          (fill(a) !== fill(b) ? fill(b) - fill(a) : a.run.length - b.run.length)
      )
      .slice(0, 5)
      .map(item => item.run);
  };
}
const candidates = (bars, kind, hasMembers, library, extra = []) => runsFor(kind, hasMembers, library, extra)(bars);
function summaryOf(gap) {
  const span = clock(gap.start) + '–' + clock(gap.end);
  return (
    gap.title +
    ' · ' +
    span +
    ' · ' +
    (gap.bars !== undefined ? `${gap.bars} 小节` : `${Math.trunc(round(gap.end - gap.start))} 秒`)
  );
}
/** Each cheer contributes in file order, including overlapping cheers. Exactly half is already filled. */ function openGaps(
  all,
  chart
) {
  if (!all.length || !chart.events?.length) return all;
  const sorted = [...all].sort((a, b) => a.start - b.start),
    visit = overlapping(sorted),
    covered = new Map(),
    offset = offsetOf(chart);
  for (const event of chart.events) {
    if (event.kind === 'part') continue;
    const start = event.start - offset,
      end = event.end - offset;
    if (Number.isNaN(start) || Number.isNaN(end)) return [];
    visit(start, end, (i, seconds) => covered.set(sorted[i], (covered.get(sorted[i]) ?? 0) + seconds));
  }
  return all.filter(gap => (covered.get(gap) ?? 0) < (gap.end - gap.start) * 0.5);
}
/** Without a grid show time gaps. With a grid offer only gaps that fit at least one run. */
function suggestions(lyrics, duration, grid, chart, library, { extra = [] } = {}) {
  const wordTimed = linesOf(lyrics).some(line => Array.isArray(line.words) && line.words.length > 0);
  const confidence = !grid ? 'gapOnly' : grid.source === 'beatMap' && wordTimed ? 'high' : 'medium',
    hasMembers = (chart.members || []).length > 0;
  const choices = memo(kind => memo(runsFor(kind, hasMembers, library, Array.isArray(extra) ? extra : [])));
  return openGaps(gaps(lyrics, duration, grid), chart).flatMap(gap => {
    const runs = grid ? choices(gap.kind)(gap.bars).map(run => [...run]) : []; // Rank per position and bar count. Copy editable run lists.
    if (grid && !runs.length) return [];
    return [
      {
        id: gap.kind + '-' + Math.trunc(round(gap.start * 10)),
        gap,
        candidates: runs,
        confidence,
        confidenceTitle: CONFIDENCE_TITLES[confidence],
        summary: summaryOf(gap),
      },
    ];
  });
}
/** Place the selected run in chart time. Earlier MIXes take spare bars first, the last reaches the gap end. */
function suggestionEvents(suggestion, choice, grid, member, chartOffset = 0) {
  const { gap, candidates } = suggestion ?? {};
  if (!gap || !grid || gap.bars === undefined || gap.barStart === undefined) return [];
  if (!Array.isArray(candidates) || !validIndex(candidates, choice)) return [];
  const run = candidates[choice];
  let spare = gap.bars - sum(run, mix => mix.bars[0]),
    cursor = gap.barStart;
  return run.map((mix, index) => {
    const [low, high] = mix.bars,
      extra = spare <= 0 ? 0 : Math.min(spare, high - low);
    spare -= extra;
    const finish = cursor + (low + extra) * barOf(grid),
      end = index === run.length - 1 ? Math.max(finish, gap.end) : finish;
    const event = mixEvent(mix, cursor + chartOffset, end + chartOffset, member);
    event.steps = autoSteps(cheer.wordCount(mix.text), cursor, end, grid);
    cursor = end;
    return event;
  });
}
/** MIX and calls chain one after another; sing-along calls, parts and notes do not. */
const chains = event => cheer.isChant(event.kind) && event.echo !== true;
/** First index whose value is strictly later, or the length. Times are nondecreasing. */ function firstAfter(
  times,
  time
) {
  let lo = 0,
    hi = times.length;
  while (lo < hi) {
    const mid = lo + ((hi - lo) >>> 1);
    if (times[mid] <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
/** A long event can outlast several later ones. Only skip a prefix when ALL its events ended. */
function prefixMax(items, field) {
  let latest = -Infinity;
  return items.map(item => (latest = Math.max(latest, field === undefined ? item : item[field])));
}
function overlapping(rows, endOf = row => row.end) {
  const ends = rows.map(endOf),
    latest = prefixMax(ends);
  return (start, end, visit) => {
    for (let i = firstAfter(latest, start); i < rows.length && rows[i].start < end; i++) {
      const seconds = Math.min(ends[i], end) - Math.max(rows[i].start, start);
      if (seconds > 0) visit(i, seconds);
    }
  };
}
const afterTolerance = time => time + 1e-6,
  startsLater = (start, time) => start > afterTolerance(time);
const trustedEnd = line => (line.estimated ? -Infinity : line.end - 1e-6);
function nextStart(items, time, startOf = item => item.start) {
  // Unlike firstAfter, accept unsorted events or lyric spans in file order.
  let next = Infinity;
  items.forEach((item, i) => {
    const start = startOf(item, i);
    if (startsLater(start, time)) next = Math.min(next, start);
  });
  return next;
}
const nextLyricStart = (list, time, starts) =>
  starts && finite(time)
    ? starts[firstAfter(starts, afterTolerance(time))]
    : list.find(span => startsLater(span.start, time))?.start;
function resized(event, start, end) {
  const out = { ...event, start, end };
  if (Array.isArray(event.steps))
    out.steps = event.steps.map(step => (step * (end - start)) / (event.end - event.start));
  return out;
}
/** Mutate only the event array owned by this edit. Lyric and neighbour times are playback seconds. */
function fit(chart, index, spanList, grid, { movingStart = false, nearby, starts, ends, countWords = wordCount } = {}) {
  const event = chart.events[index],
    offset = offsetOf(chart);
  if (!chains(event)) return;
  const keepTaps = event.tapped === true && !movingStart;
  let start = event.start - offset;
  if (!keepTaps && spanList.length) {
    const limit = afterTolerance(start); // Only a trusted end may shift the start. A guess could consume the interlude.
    const line = ends
      ? spanList[firstAfter(ends, start)]
      : spanList.find(span => start < trustedEnd(span) && span.start <= limit);
    if (line && line.start <= limit) start = grid ? nextBeat(grid, line.end) : line.end;
  }
  const nextLine = spanList.length ? (nextLyricStart(spanList, start, starts) ?? null) : null,
    earlier = [];
  let nextEvent = Infinity;
  const peers = nearby?.(start, event.start - offset);
  for (let k = 0; k < (peers ?? chart.events).length; k++) {
    const i = peers ? peers[k] : k;
    if (i === index || !(i in chart.events) || !chains(chart.events[i])) continue;
    const other = chart.events[i],
      time = other.start - offset;
    if (startsLater(time, start)) nextEvent = Math.min(nextEvent, time);
    if (!keepTaps && time < start - 1e-6 && startsLater(other.end - offset, start) && start - time >= MIN_EVENT_LENGTH)
      earlier.push(i);
  }
  if (keepTaps) {
    const end = event.end - offset,
      lastWord = start + (Array.isArray(event.steps) && event.steps.length ? event.steps.at(-1) : 0);
    const trimmed = Math.max(
      Math.min(end, nextLine ?? Infinity, nextEvent),
      lastWord + MIN_EVENT_LENGTH,
      start + MIN_EVENT_LENGTH
    );
    if (trimmed < end - 1e-9) chart.events[index] = { ...event, end: trimmed + offset };
    return;
  }
  let end = Math.min(nextLine ?? start + (event.end - event.start), nextEvent);
  if (grid && nextLine !== null && nextLine <= nextEvent) {
    const bar = barOf(grid),
      before = grid.anchor + Math.floor((nextLine - grid.anchor) / bar + 1e-6) * bar;
    if (before > start + grid.beat) end = before;
  }
  end = Math.min(end, chart.song.duration + 5 - offset);
  if (!(end - start >= MIN_EVENT_LENGTH)) return;
  for (const i of earlier) {
    const other = chart.events[i];
    chart.events[i] = resized(other, other.start - offset + offset, start + offset);
  }
  const fitted = { ...event, start: start + offset, end: end + offset },
    count = countWords(fitted.text);
  if (count > 0) fitted.steps = autoSteps(count, start, end, grid);
  else delete fitted.steps;
  delete fitted.tapped; // The tapping is replaced (the editor asks first when it was tapped).
  chart.events[index] = fitted;
}
const spanArray = value => (Array.isArray(value) ? value : []);
/** Replace event rows only. Fit the entry on the next beat or return null. */
function insertMix(chart, entry, position, grid, member, { spans: spanList = [] } = {}) {
  const offset = offsetOf(chart);
  if (!finite(position)) return null;
  const start = grid ? nextBeat(grid, position) : Math.max(0, position);
  const end = Math.min(start + entry.bars[0] * (grid ? barOf(grid) : 2), chart.song.duration + 5 - offset);
  if (!(end > start)) return null;
  const event = mixEvent(entry, start + offset, end + offset, member);
  event.steps = autoSteps(cheer.wordCount(entry.text), start, end, grid);
  const index = chart.events.push(event) - 1;
  fit(chart, index, spanArray(spanList), grid);
  return index;
}
/** Fit one call or MIX between the sung lines and its neighbours. Moving the start replaces any tapping. */
function fitToLyricGap(chart, index, spanList, grid, { movingStart = false } = {}) {
  if (validIndex(chart.events, index)) fit(chart, index, spanArray(spanList), grid, { movingStart });
}
function lyricTimes(lines) {
  // Sorted starts make the first live end the earliest possible overlap.
  const starts = new Array(lines.length),
    ends = new Array(lines.length);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!finite(line?.start) || !finite(line.end) || (i && line.start < starts[i - 1])) return;
    starts[i] = line.start;
    ends[i] = Math.max(i ? ends[i - 1] : -Infinity, trustedEnd(line));
  }
  return { starts, ends };
}
/** Fit all MIX in their original start order. Calls can bound a gap but are not moved. */ function fitAllMixToLyricGaps(
  chart,
  spanList,
  grid
) {
  const { events } = chart,
    offset = offsetOf(chart),
    indices = events.map((_, i) => i);
  const order = indices.filter(i => events[i].kind === 'mix').sort((i, j) => events[i].start - events[j].start);
  const waiting = indices.filter(i => chains(events[i])).sort((i, j) => events[j].start - events[i].start);
  let ordered = waiting.every(i => finite(events[i].start)),
    floor = -Infinity; // A shifted MIX may follow the next edit. Prune by original start.
  let active = [],
    previous,
    peers;
  const nearby = (start, from) => {
    ordered = ordered && start >= from && from >= floor;
    if (!ordered) return;
    floor = from;
    if (start === previous) return peers;
    previous = start;
    while (waiting.length && !startsLater(events[waiting.at(-1)].start - offset, start)) active.push(waiting.pop());
    active = active.filter(i => !(events[i].start - offset < floor && events[i].end - offset <= floor));
    const stable = start + offset - offset === start; // Rows tied in file time cannot shorten or bound one another.
    peers = active.filter(i => !stable || events[i].start - offset !== start);
    if (waiting.length) peers.push(waiting.at(-1));
    return peers;
  };
  const lines = spanArray(spanList),
    options = { nearby, countWords: memo(wordCount), ...(order.length > 1 && lyricTimes(lines)) };
  for (const i of order) fit(chart, i, lines, grid, options);
}
/** Spread existing words over the event, finishing before the next sung line. Leave its edges in place. */
function redistributeSteps(chart, index, grid, spanList = []) {
  if (!validIndex(chart.events, index)) return;
  const event = chart.events[index],
    offset = offsetOf(chart),
    count = wordCount(event.text),
    start = event.start - offset;
  let end = event.end - offset;
  const line = nextLyricStart(spanArray(spanList), start);
  if (line !== undefined && line < end && line - start >= MIN_EVENT_LENGTH) end = line;
  if (count > 0 && cheer.isChant(event.kind)) {
    chart.events[index] = { ...event, steps: autoSteps(count, start, end, grid) };
  } else if (Object.hasOwn(event, 'steps')) {
    const { steps, ...rest } = event;
    chart.events[index] = rest;
  }
}
/** Append the chosen run, then fit each of its events against the complete run and its neighbours. */
function acceptSuggestion(chart, suggestion, choice, grid, member, { spans: spanList = [] } = {}) {
  const events = suggestionEvents(suggestion, choice, grid, member, offsetOf(chart));
  if (!events.length) return;
  const first = chart.events.length;
  chart.events.push(...events);
  for (let index = first; index < chart.events.length; index++) fit(chart, index, spanArray(spanList), grid);
}
/** Move either edge, within the song limits, stretching word times with it. Reject spans under 0.05 s. */
function shift(chart, index, { start = 0, end = 0 } = {}) {
  if (!validIndex(chart.events, index)) return;
  const event = chart.events[index],
    newStart = Math.max(0, event.start + start),
    newEnd = Math.min(event.end + end, chart.song.duration + 5);
  if (newEnd - newStart >= MIN_EVENT_LENGTH - 1e-9) chart.events[index] = resized(event, newStart, newEnd);
}
const eventEdits = Object.freeze({
  insertMix,
  fitToLyricGap,
  fitAllMixToLyricGaps,
  redistributeSteps,
  acceptSuggestion,
  shift,
});
const copiedEdits = Object.fromEntries(
  Object.entries(eventEdits).map(([name, change]) => [
    name,
    (chart, ...args) => {
      // Copy even on refusal.
      const next = clone(chart),
        index = change(next, ...args);
      return index === undefined ? next : { chart: next, index };
    },
  ])
);
module.exports = {
  BEATS_PER_BAR,
  MIN_EVENT_LENGTH,
  LINE_LEAD,
  MINIMUM_BARS,
  MINIMUM_SECONDS,
  RUNS,
  GAP_TITLES,
  CONFIDENCE_TITLES,
  POSITION_TITLES,
  GRID_BPM,
  makeGrid,
  barLine,
  nextBeat,
  gridFromTaps,
  gridFromWordPresses,
  gridFromBPM,
  autoSteps,
  effectiveSteps,
  activeWord,
  defaultLength,
  libraryEntries,
  entryById,
  mixEntry,
  hasNameSlot,
  mixEvent,
  firstAfter,
  prefixMax,
  overlapping,
  nextStart,
  endOfLine,
  lineEnds,
  spans,
  gaps,
  candidates,
  suggestions,
  suggestionEvents,
  eventEdits,
  ...copiedEdits,
  clock,
  median,
  clone,
  mapChildren,
  finite,
  isString,
  round,
  validIndex,
  offsetOf,
};
