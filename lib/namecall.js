'use strict';
// Member name calls are ordinary call events. Only the pattern name identifies them.
const cheer = require('./cheer');
const suggest = require('./suggest');

const NAMES = { once: '名前', four: '名前4連' };
const TIMES = { once: 1, four: 4 };
const BARS = { once: 2, four: 8 };
const MAX_EVENTS = 2000; // spec/README.md §3.1; the reader does not export this limit.
// Small kana that share the mora of the kana before them (full and half width), and the sound
// marks that belong to it: combining (a name typed in decomposed form) and half-width.
const SMALL_KANA = new Set('ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶｧｨｩｪｫｬｭｮ');
const SOUND_MARKS = new Set('\u3099\u309A\uFF9E\uFF9F');
const KANA_LETTER = /^(?=\p{L})[\p{Script=Hiragana}\p{Script=Katakana}]$/u;
const HALF_WIDTH = /^[\uFF66-\uFF9F]$/u;
const LONG = 'ー', LONG_HALF = 'ｰ';
const isKana = character => KANA_LETTER.test(character) || SOUND_MARKS.has(character);
const isLong = character => character === LONG || character === LONG_HALF;
/** The long mark that goes with a mora: half-width after half-width kana. */
const longFor = mora => ([...mora].every(c => HALF_WIDTH.test(c)) ? LONG_HALF : LONG);

function moras(text) {
  const result = [];
  for (const character of text) {
    if (result.length && (SMALL_KANA.has(character) || SOUND_MARKS.has(character))) result[result.length - 1] += character;
    else result.push(character);
  }
  return result;
}

function shout(name, pattern) {
  // Composed form, so a kana and its sound mark typed apart are one character again.
  const text = typeof name === 'string' ? cheer.trimmed(name).normalize('NFC') : '';
  if (!text) return '';
  const all = moras(text);
  if (pattern === 'once') {
    const last = all.at(-1);
    return [...last].every(isKana) ? text + longFor(last) : text;
  }
  const [first, ...rest] = all;
  if (![...first].every(isKana) || (rest[0] && isLong(rest[0][0]))) return text;
  return first + longFor(first) + rest.join('');
}

function callText(shoutText, pattern) {
  const literal = shoutText.replace(/[{}]/g, brace => brace + brace);
  const word = /[！!]$/u.test(literal) ? literal : literal + '！';
  return word.repeat(TIMES[pattern]);
}

function patternOf(event) {
  if (event?.kind !== 'call') return null;
  if (event.name === NAMES.once) return 'once';
  if (event.name === NAMES.four) return 'four';
  return null;
}

/**
 * The member singing over [start, end) (file times): the part overlapping it longest (ties: the
 * earlier start), its first member listed in the chart. With `within` above 0, when no part
 * overlaps, the part that ended last within that many seconds before `start` counts too.
 */
function singer(chart, start, end, { within = 0 } = {}) {
  let best = null, longest = 0, recent = null;
  for (const part of chart.events) {
    // A draft kept by the browser may hold anything; a part without times or members sings nothing.
    if (part?.kind !== 'part' || !Array.isArray(part.members) || !Number.isFinite(part.start) || !Number.isFinite(part.end)) continue;
    const overlap = Math.min(end, part.end) - Math.max(start, part.start);
    if (overlap > 0 && (overlap > longest || (overlap === longest && part.start < best.start))) {
      best = part;
      longest = overlap;
    } else if (within > 0 && part.end <= start && start - part.end <= within && (!recent || part.end > recent.end)) {
      recent = part;
    }
  }
  const part = best ?? recent;
  return part?.members.find(id => chart.members?.some(member => member.id === id)) ?? null;
}

/** Whether an event is one of this module's with its name written out: a call with text, no sing-along, no name slot. */
function written(event) {
  if (patternOf(event) === null || event.echo === true || typeof event.text !== 'string') return false;
  const tokens = cheer.parseSlots(event.text);
  return tokens !== null && tokens.every(token => Object.hasOwn(token, 'literal'));
}

/** The one shout a written name call repeats, as its text has it, or null when its words differ (it says something else). */
function repeated(event) {
  const words = written(event) ? cheer.words(event.text) : [];
  return words.length && words.every(word => word === words[0]) ? words[0] : null;
}

function remembered(chart, member, pattern) {
  let latest = null;
  for (const event of chart.events) {
    // One whose maker put a name slot in it follows the member table by itself, and one that says
    // something else than a name over and over only shares the name "名前": nothing to carry over.
    if (patternOf(event) === pattern && repeated(event) !== null && Array.isArray(event.members) && event.members.length === 1 &&
        event.members[0] === member && (!latest || event.start > latest.start)) latest = event;
  }
  return latest === null ? null : repeated(latest).replace(/[！!]+$/u, '').replace(/\{\{|\}\}/g, pair => pair[0]);
}

/**
 * The text for a name call handed from member `from` to member `to`, or null when it should stay
 * as it is: the event at `index` must be one this module writes (the pattern's name, its name
 * written out, one shout repeated as the pattern has it), `to` a member of the chart other than
 * `from`, and the new text within the limit. A call that only happens to be named "名前" and says
 * something else is left alone. The new name is the way it was last written for `to` elsewhere in
 * the chart, else the usual stretch.
 */
function retarget(chart, index, from, to) {
  const event = chart.events[index], pattern = patternOf(event);
  const person = chart.members?.find(item => item.id === to);
  if (!pattern || repeated(event) === null || !person || typeof from !== 'string' || from === to) return null;
  if (cheer.words(event.text).length !== TIMES[pattern]) return null;
  const others = { ...chart, events: chart.events.filter((_, i) => i !== index) };
  const text = callText(remembered(others, to, pattern) ?? shout(person.name, pattern), pattern);
  return cheer.length(text) <= cheer.TEXT_LIMIT.call && text !== event.text ? text : null;
}

/**
 * `retarget` as a change to the event: `{ text, readings: undefined }`, plus `steps: undefined` and
 * `tapped: undefined` when the new text splits into a different number of words than the event has
 * word times (a name with "!" in it), since steps must match the words (spec §5.3); with the same
 * count the times stay. Fields set to undefined are to be removed. Null when `retarget` is.
 */
function retargetChange(chart, index, from, to) {
  const text = retarget(chart, index, from, to);
  if (text === null) return null;
  const change = { text, readings: undefined };
  const steps = chart.events[index].steps;
  if (Array.isArray(steps) && steps.length !== cheer.words(text).length) { change.steps = undefined; change.tapped = undefined; }
  return change;
}

function nearestBar(grid, position, bar) {
  const after = suggest.barLine(grid, position);
  const before = after - bar;
  const first = suggest.barLine(grid, 0);
  // barLine tolerates a slightly early line; a negative line is outside playback.
  const earliest = first < 0 ? first + bar : first;
  return Math.max(earliest, position <= before + bar / 2 ? before : after);
}

// The web editor's timeline gives a line the cheers that start from 0.3 s before it (site/editor/app.js
// buildRows; Liveglow's from its start): something meant for one line starts before the next line's lead,
// and not before the line itself.
const LINE_LEAD = 0.3;
const previousBeat = (grid, time) => { const beat = suggest.nextBeat(grid, time); return beat > time + 1e-6 ? beat - grid.beat : beat; };

/**
 * Where something said after lyric line [lineStart, lineEnd] goes (playback times), at most `length`
 * long: after the line when the next line leaves room for it to start there (`fit: 'after'`, ending
 * by the next line as before), else over the line's own tail, ending at the next line's start
 * (`fit: 'tail'`), so it stays on the line it was asked for and never runs into the next one. On the
 * grid's beats when there is one. Null when not even the shortest cheer fits.
 */
function afterLine({ lineStart, lineEnd, spans = [], grid = null, length }) {
  if (![lineStart, lineEnd, length].every(Number.isFinite) || length <= 0) return null;
  // The earliest line that starts after this one, whatever order the spans come in.
  const next = Math.min(...spans.map(span => span.start).filter(time => time > lineStart + 1e-6));
  const after = grid ? suggest.nextBeat(grid, Math.max(lineEnd, lineStart)) : Math.max(lineEnd, lineStart);
  if (after < next - LINE_LEAD) {
    let end = after + length;
    if (next >= after + suggest.MIN_EVENT_LENGTH) end = Math.min(end, next);
    return { start: after, end, fit: 'after' };
  }
  let end = grid ? previousBeat(grid, next) : next;
  if (end <= lineStart + suggest.MIN_EVENT_LENGTH) end = next;
  let start = Math.max(lineStart, end - length);
  if (grid) { const onBeat = suggest.nextBeat(grid, start); if (onBeat <= end - suggest.MIN_EVENT_LENGTH) start = onBeat; }
  return end - start >= suggest.MIN_EVENT_LENGTH ? { start, end, fit: 'tail' } : null;
}

/**
 * A name call for `member` on a lyric line, added to a copy of `chart`: `{ chart, index, reason, fit }`.
 * `position` is the line's end for 'once' (after it), its start for 'four' (from the nearest bar line);
 * with `lineStart` (the line's start) a 'once' call is placed by `afterLine` and a 'four' never starts
 * before the line, so both stay on the line asked for. Playback times; the event has file times.
 */
function place(chart, { member, pattern, position, lineStart = null, lineEnd = null, grid = null, spans = [], shout: override } = {}) {
  const next = suggest.clone(chart);
  const reject = reason => ({ chart: next, index: null, reason });
  const person = chart.members?.find(item => item.id === member);
  if (!person) return reject('member');
  if (chart.events.length >= MAX_EVENTS) return reject('full');
  if (!Number.isFinite(position)) return reject('room');

  const bar = grid ? grid.beat * suggest.BEATS_PER_BAR : 2;
  const onLine = Number.isFinite(lineStart);
  let fit = null;
  let playbackStart = Math.max(0, position);
  if (grid) playbackStart = pattern === 'once' ? suggest.nextBeat(grid, position) : nearestBar(grid, position, bar);
  // The bar line nearest the line's start may be before it (in the line before): the next one, then.
  if (pattern === 'four' && onLine && grid && playbackStart < lineStart - 1e-6) playbackStart = suggest.barLine(grid, lineStart);
  let playbackEnd = playbackStart + BARS[pattern] * bar;
  if (pattern === 'four' && onLine && !grid) {
    const nextLine = Math.min(...spans.filter(span => span.start > lineStart + 1e-6).map(span => span.start));
    playbackEnd = Math.min(playbackEnd, nextLine, Number.isFinite(lineEnd) && lineEnd > lineStart ? lineEnd : Infinity, chart.song.duration);
  }
  if (pattern === 'once' && onLine) {
    const spot = afterLine({ lineStart, lineEnd: position, spans, grid, length: BARS.once * bar });
    if (!spot) return reject('room');
    ({ start: playbackStart, end: playbackEnd, fit } = spot);
    playbackStart = Math.max(0, playbackStart);
  } else if (pattern === 'once') {
    // The earliest line that starts after it, whatever order the spans come in.
    const nextLine = Math.min(...spans.map(span => span.start).filter(time => time > playbackStart + 1e-6));
    if (nextLine >= playbackStart + suggest.MIN_EVENT_LENGTH) playbackEnd = Math.min(playbackEnd, nextLine);
  }

  const offset = chart.offset ?? 0;
  const start = Math.max(0, playbackStart + offset);
  const end = Math.min(playbackEnd + offset, chart.song.duration + 5);
  if (end - start < suggest.MIN_EVENT_LENGTH - 1e-9) return reject('room');
  const text = callText(override ?? remembered(chart, member, pattern) ?? shout(person.name, pattern), pattern);
  if (cheer.length(text) > cheer.TEXT_LIMIT.call) return reject('long');
  // The event uses file times; the grid and word placement use playback times.
  const steps = suggest.autoSteps(cheer.words(text).length, start - offset, end - offset, grid);
  const index = next.events.length;
  next.events.push({ start, end, kind: 'call', text, members: [member], name: NAMES[pattern], steps });
  return { chart: next, index, reason: null, fit };
}

module.exports = { NAMES, TIMES, BARS, LINE_LEAD, moras, shout, callText, patternOf, singer, remembered, retarget, retargetChange, afterLine, place };
