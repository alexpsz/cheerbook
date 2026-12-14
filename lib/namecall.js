'use strict'; // Member name calls are ordinary call events. Only the pattern name identifies them.
const cheer = require('./cheer'),
  suggest = require('./suggest');
const NAMES = { once: '名前', four: '名前4連' },
  TIMES = { once: 1, four: 4 },
  BARS = { once: 2, four: 8 };
// A mora includes attached small kana of either width and combining or half-width sound marks.
const SMALL_KANA = 'ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶｧｨｩｪｫｬｭｮ',
  SOUND_MARKS = '\u3099\u309A\uFF9E\uFF9F',
  ATTACHED = new Set(SMALL_KANA + SOUND_MARKS);
const KANA_LETTER = /^(?=\p{L})[\p{Script=Hiragana}\p{Script=Katakana}]$/u,
  HALF_WIDTH = /^[\uFF66-\uFF9F]$/u,
  LONG = 'ー',
  LONG_HALF = 'ｰ';
const isKana = character => KANA_LETTER.test(character) || SOUND_MARKS.includes(character),
  isLong = character => character === LONG || character === LONG_HALF;
/** The long mark that goes with a mora: half-width after half-width kana. */
const longFor = mora => ([...mora].every(c => HALF_WIDTH.test(c)) ? LONG_HALF : LONG);
function moras(text) {
  const parts = [];
  for (const c of text) {
    if (parts.length && ATTACHED.has(c)) parts[parts.length - 1] += c;
    else parts.push(c);
  }
  return parts;
}
function shout(name, pattern) {
  const text = typeof name === 'string' ? cheer.trimmed(name).normalize('NFC') : ''; // Rejoin kana typed separately from their sound marks.
  if (!text) return '';
  const parts = moras(text),
    once = pattern === 'once',
    syllable = parts.at(once ? -1 : 0);
  if (![...syllable].every(isKana) || (!once && isLong(parts[1]?.[0]))) return text;
  const split = once ? text.length : syllable.length;
  return text.slice(0, split) + longFor(syllable) + text.slice(split);
}
function callText(shoutText, pattern) {
  const literal = shoutText.replace(/[{}]/g, brace => brace + brace);
  return (/[！!]$/u.test(literal) ? literal : literal + '！').repeat(TIMES[pattern]);
}
function patternOf(event) {
  if (event?.kind !== 'call') return null;
  return event.name === NAMES.once ? 'once' : event.name === NAMES.four ? 'four' : null;
}
function singer(chart, start, end, { within = 0 } = {}) {
  // Rank by overlap, start, then file order. Optionally take the last part in range.
  let best = null,
    longest = 0,
    recent = null;
  for (const part of chart.events) {
    // A draft kept by the browser may hold anything; a part without times or members sings nothing.
    if (
      part?.kind !== 'part' ||
      !Array.isArray(part.members) ||
      !Number.isFinite(part.start) ||
      !Number.isFinite(part.end)
    )
      continue;
    const overlap = Math.min(end, part.end) - Math.max(start, part.start);
    if (overlap > 0 && (overlap > longest || (overlap === longest && part.start < best.start))) {
      best = part;
      longest = overlap;
    } else if (within > 0 && part.end <= start && start - part.end <= within && (!recent || part.end > recent.end))
      recent = part;
  }
  const part = best ?? recent;
  return part?.members.find(id => chart.members?.some(member => member.id === id)) ?? null;
}
/** A written name, optionally repeated a specific number of times. A sing-along or a name slot supplies no spelling. */ function repeated(
  event,
  count
) {
  if (!patternOf(event) || event.echo === true || typeof event.text !== 'string') return null;
  if (!cheer.parseSlots(event.text)?.every(token => Object.hasOwn(token, 'literal'))) return null;
  const words = cheer.words(event.text);
  return words.length && (count === undefined || words.length === count) && words.every(word => word === words[0])
    ? words[0]
    : null;
}
function latestSpelling(events, member, pattern, except) {
  let latest = null,
    spelling = null,
    index = -1;
  for (const event of events) {
    if (
      ++index === except ||
      patternOf(event) !== pattern ||
      !Array.isArray(event?.members) ||
      event.members.length !== 1 ||
      event.members[0] !== member ||
      (latest && !(event.start > latest.start))
    )
      continue;
    const word = repeated(event);
    if (word !== null) {
      latest = event;
      spelling = word;
    }
  }
  return spelling?.replace(/[！!]+$/u, '').replace(/\{\{|\}\}/g, pair => pair[0]) ?? null;
}
const remembered = (chart, member, pattern) => latestSpelling(chart.events, member, pattern);
function retarget(chart, index, from, to) {
  // Use the new member's last spelling for exact repeats. Skip custom or overlong calls.
  const event = chart.events[index],
    pattern = patternOf(event),
    person = chart.members?.find(item => item.id === to);
  if (!pattern || repeated(event, TIMES[pattern]) === null || !person || typeof from !== 'string' || from === to)
    return null;
  const text = callText(latestSpelling(chart.events, to, pattern, index) ?? shout(person.name, pattern), pattern);
  return cheer.length(text) <= cheer.TEXT_LIMIT.call && text !== event.text ? text : null;
}
/** Clear readings on replacement. Preserve steps only while the word count still fits (§5.3). */
function retargetChange(chart, index, from, to) {
  const text = retarget(chart, index, from, to);
  if (text === null) return null;
  const change = { text, readings: undefined },
    steps = chart.events[index].steps;
  if (Array.isArray(steps) && steps.length !== cheer.wordCount(text)) {
    change.steps = undefined;
    change.tapped = undefined;
  }
  return change;
}
function nearestBar(grid, position, bar) {
  const after = suggest.barLine(grid, position),
    before = after - bar,
    first = suggest.barLine(grid, 0);
  const earliest = first < 0 ? first + bar : first; // barLine tolerates a slightly early line; a negative line is outside playback.
  return Math.max(earliest, position <= before + bar / 2 ? before : after);
}
const { LINE_LEAD } = suggest;
const previousBeat = (grid, time) => {
  const beat = suggest.nextBeat(grid, time);
  return beat > time + 1e-6 ? beat - grid.beat : beat;
};
/** Prefer the space after the line in playback seconds. Fit inside the line when necessary. */
function afterLine({ lineStart, lineEnd, spans = [], grid = null, length }) {
  if (![lineStart, lineEnd, length].every(Number.isFinite) || length <= 0) return null;
  const next = suggest.nextStart(spans, lineStart),
    earliest = Math.max(lineEnd, lineStart),
    after = grid ? suggest.nextBeat(grid, earliest) : earliest;
  if (after < next - LINE_LEAD) {
    let end = after + length;
    if (next >= after + suggest.MIN_EVENT_LENGTH) end = Math.min(end, next);
    return { start: after, end, fit: 'after' };
  }
  let end = grid ? previousBeat(grid, next) : next;
  if (end <= lineStart + suggest.MIN_EVENT_LENGTH) end = next;
  let start = Math.max(lineStart, end - length);
  if (grid) {
    const onBeat = suggest.nextBeat(grid, start);
    if (onBeat <= end - suggest.MIN_EVENT_LENGTH) start = onBeat;
  }
  return end - start >= suggest.MIN_EVENT_LENGTH ? { start, end, fit: 'tail' } : null;
}
/** Start no earlier than the chosen line. Place a single call or a bar of four, then convert to file time. */
function nameCall(
  chart,
  { member, pattern, position, lineStart = null, lineEnd = null, grid = null, spans = [], shout: override } = {}
) {
  const person = chart.members?.find(item => item.id === member);
  if (!person) return { reason: 'member' };
  if (chart.events.length >= cheer.MAX_EVENTS) return { reason: 'full' };
  if (!Number.isFinite(position)) return { reason: 'room' };
  const bar = grid ? grid.beat * suggest.BEATS_PER_BAR : 2,
    onLine = Number.isFinite(lineStart);
  let fit = null,
    playbackStart = Math.max(0, position);
  if (grid) playbackStart = pattern === 'once' ? suggest.nextBeat(grid, position) : nearestBar(grid, position, bar);
  // The bar line nearest the line's start may be before it (in the line before): the next one, then.
  if (pattern === 'four' && onLine && grid && playbackStart < lineStart - 1e-6)
    playbackStart = suggest.barLine(grid, lineStart);
  let playbackEnd = playbackStart + BARS[pattern] * bar;
  if (pattern === 'four' && onLine && !grid) {
    const nextLine = suggest.nextStart(spans, lineStart);
    playbackEnd = Math.min(
      playbackEnd,
      nextLine,
      Number.isFinite(lineEnd) && lineEnd > lineStart ? lineEnd : Infinity,
      chart.song.duration
    );
  }
  if (pattern === 'once' && onLine) {
    const spot = afterLine({ lineStart, lineEnd: position, spans, grid, length: BARS.once * bar });
    if (!spot) return { reason: 'room' };
    ({ start: playbackStart, end: playbackEnd, fit } = spot);
    playbackStart = Math.max(0, playbackStart);
  } else if (pattern === 'once') {
    const nextLine = suggest.nextStart(spans, playbackStart);
    if (nextLine >= playbackStart + suggest.MIN_EVENT_LENGTH) playbackEnd = Math.min(playbackEnd, nextLine);
  }
  const offset = chart.offset ?? 0,
    start = Math.max(0, playbackStart + offset),
    end = Math.min(playbackEnd + offset, chart.song.duration + 5);
  if (end - start < suggest.MIN_EVENT_LENGTH - 1e-9) return { reason: 'room' };
  const text = callText(override ?? remembered(chart, member, pattern) ?? shout(person.name, pattern), pattern);
  if (cheer.length(text) > cheer.TEXT_LIMIT.call) return { reason: 'long' };
  const steps = suggest.autoSteps(cheer.wordCount(text), start - offset, end - offset, grid); // Grid and words use playback time. Cues use file time.
  return { event: { start, end, kind: 'call', text, members: [member], name: NAMES[pattern], steps }, fit };
}
function place(chart, options) {
  const next = suggest.clone(chart),
    { event, fit, reason } = nameCall(chart, options);
  return event
    ? { chart: next, index: next.events.push(event) - 1, reason: null, fit }
    : { chart: next, index: null, reason };
}
module.exports = {
  NAMES,
  TIMES,
  BARS,
  LINE_LEAD,
  moras,
  shout,
  callText,
  patternOf,
  singer,
  remembered,
  retarget,
  retargetChange,
  afterLine,
  nameCall,
  place,
};
