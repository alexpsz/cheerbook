'use strict';
// How the web editor's lyric list moves and lights, ported from Liveglow's 歌词 view
// (NowPlayingLyricsModel and LyricsListView): the list moves to a line 0.3 s before it starts,
// the focus line sits at 30% of the list's height, lines below follow as a wave, every line is a
// dim ink with the sung part filling to full ink (word by word when timed, otherwise a smooth
// sweep over the line), other lines are slightly smaller, and a manual scroll holds the list
// for 4 s. Reduce Motion: no movement or scale, whole-line highlight. The cheers a watcher reads
// in the list light a whole word at a time, as the band marks them (`cueInks`). Pure: no DOM.

const suggest = require('./suggest');

const FOCUS_LEAD = 0.3;
const ANCHOR = 0.3;
const MANUAL_SCROLL_HOLD = 4;
const DIM_INK = 0.42;
// Liveglow keeps 4.5:1 against its brightest backdrop; on the site's own surfaces 0.65 does.
const DIM_INK_INCREASED = 0.65;
const OTHER_LINE_SCALE = 0.98;

const finite = value => typeof value === 'number' && Number.isFinite(value);

/** The line the list moves to: the last whose start is within `lead` of `position`, or -1. */
function focusIndex(starts, position, lead = FOCUS_LEAD) {
  const t = (finite(position) ? position : 0) + lead;
  let index = -1;
  for (let i = 0; i < starts.length; i++) { if (starts[i] <= t) index = i; else break; }
  return index;
}

/**
 * The time the page's clock shows: the position, but never past the song's length. A video
 * usually runs on after the song (an MV's outro), and the clock would otherwise count past the
 * total beside it (4:46.7 of 4:43). A length that is not a positive number leaves it as it is.
 */
function clockTime(position, length) {
  const at = finite(position) ? position : 0;
  return finite(length) && length > 0 ? Math.min(at, length) : at;
}

/** Seconds until `focusIndex` next changes, or null after the last line. */
function secondsUntilFocusChange(starts, position, lead = FOCUS_LEAD) {
  const t = (finite(position) ? position : 0) + lead;
  const next = starts.find(start => start > t);
  return next === undefined ? null : Math.max(0, next - t);
}

/**
 * The sweep of a line without word timing: `{ start, span }` in song time. It runs to the next
 * line's start; the last line takes its own duration (or 4.8 s), at most the song's end; never
 * shorter than 0.75 s. `lines` are `{ start, end? }` sorted by start.
 */
function sweep(lines, index, songDuration = 0) {
  const line = lines[index];
  if (!line || !finite(line.start)) return null;
  const next = lines[index + 1];
  const given = finite(line.end) && line.end > line.start ? line.end - line.start : 0;
  const lineDuration = Math.max(0.45, Math.min(12, given > 0 ? given : next && next.start > line.start ? next.start - line.start : 4.8));
  const end = next && next.start > line.start ? next.start : Math.min(songDuration > 0 ? songDuration : line.start + 4, line.start + lineDuration);
  return { start: line.start - 0.02, span: Math.max(0.75, end - line.start) };
}

/** A sweep's progress at `time`, eased (smoothstep), 0–1. */
function sweepProgress(lineSweep, time) {
  if (!lineSweep) return 0;
  const linear = Math.min(1, Math.max(0, (time - lineSweep.start) / lineSweep.span));
  return linear * linear * (3 - 2 * linear);
}

/**
 * How much of the focus line is lit, as a width along its characters: `widths` are the drawn
 * widths of its characters in order. With `words` (`[{ start, end, from, to }]`, character
 * ranges [from, to) with their times) each word fills continuously from its start to its end;
 * otherwise `lineSweep` lights the line with its eased progress.
 */
function litWidth(widths, time, { words = null, lineSweep = null } = {}) {
  const total = widths.reduce((sum, width) => sum + Math.max(0, width), 0);
  const left = index => widths.slice(0, index).reduce((sum, width) => sum + Math.max(0, width), 0);
  if (words && words.length) {
    let lit = 0;
    for (const word of words) {
      if (!(time >= word.start)) break;
      const from = left(word.from), to = left(word.to);
      if (finite(word.end) && word.end > word.start && time < word.end) return from + (to - from) * (time - word.start) / (word.end - word.start);
      lit = to;
    }
    return lit;
  }
  return sweepProgress(lineSweep, time) * total;
}

/** A character's ink from dim (0) to full (1): a soft edge `feather` wide leads the fill. */
function brightness(charLeft, lit, feather) {
  if (!(feather > 0)) return lit > charLeft ? 1 : 0;
  return Math.min(1, Math.max(0, (lit - charLeft) / feather));
}

/** The soft edge that leads a fill: 0.9 of the size of the text it runs along. */
const feather = size => size * 0.9;

/**
 * Each character's ink, dim (0) to full (1), for a text filled up to `time`: `fill` holds the drawn
 * `widths` of its characters, their offsets `along` the text, the `feather` in the same unit, and
 * `words` or `lineSweep` as `litWidth` takes them. In steps of 1/50, so a frame that changes
 * nothing writes nothing.
 */
function fillInks(fill, time) {
  const lit = litWidth(fill.widths, time, { words: fill.words, lineSweep: fill.lineSweep });
  return fill.along.map(left => Math.round(brightness(left, lit, fill.feather) * 50) / 50);
}

/**
 * Timed words as `litWidth` takes them (`[{ start, end, from, to }]`): `words` are `{ start, end?,
 * count }` in order, `count` the characters each is drawn with. A word fills from its start to its
 * own end, else to the next word's start, else (the last) to `end`.
 */
function wordRanges(words, end) {
  let at = 0;
  return words.map((word, i) => {
    const next = words[i + 1];
    const range = { start: word.start, end: finite(word.end) ? word.end : next ? next.start : end, from: at, to: at + word.count };
    at += word.count;
    return range;
  });
}

/**
 * A cheer's words as character ranges with their times (`[{ start, end, from, to }]`, as
 * `wordRanges` gives them): `chars` are the characters of its text as drawn, `cue` one of
 * lib/editor.js's `watchCues` (its `words` and the cheer time each starts in `steps`, the ones the
 * band marks; `start`, `end`). What is written between two words lights with the word after it,
 * what follows the last word with that word. Where the words are not found in the text one after
 * another, the whole cheer is one word.
 */
function cueWordRanges(chars, cue) {
  const whole = wordRanges([{ start: cue.start, count: chars.length }], cue.end);
  const { words, steps } = cue;
  if (!Array.isArray(words) || !words.length || !Array.isArray(steps) || steps.length !== words.length) return whole;
  // Where each character ends in the text: a place in the string as a count of characters.
  const places = new Map([[0, 0]]);
  let length = 0;
  chars.forEach((char, i) => { length += char.length; places.set(length, i + 1); });
  const text = chars.join(''), timed = [];
  let at = 0, from = 0;
  for (let i = 0; i < words.length; i++) {
    const found = text.indexOf(words[i], at);
    const to = found < 0 ? undefined : i === words.length - 1 ? chars.length : places.get(found + words[i].length);
    if (to === undefined) return whole;
    timed.push({ start: steps[i], count: to - from });
    at = found + words[i].length;
    from = to;
  }
  return wordRanges(timed, cue.end);
}

/** How a cheer in the watching list lights, as `cueInks` takes it: its words found in its drawn `chars`. */
function cueFill(chars, cue) {
  return { words: cueWordRanges(chars, cue) };
}

/**
 * Each character of a cheer at `time`: full ink (1) once its word is shouted, the resting ink (0) before. A cheer
 * has no time per character, so a word lights whole, at the moment the band marks it (lib/suggest.js activeWord).
 */
function cueInks(fill, time) {
  const active = suggest.activeWord(fill.words.map(word => word.start), 0, time);
  const inks = [];
  fill.words.forEach((word, i) => { for (let c = word.from; c < word.to; c++) inks[c] = active !== null && i <= active ? 1 : 0; });
  return inks;
}

/** The dim ink of every line (and of the focus line's part still to come). */
const dimInk = increasedContrast => (increasedContrast ? DIM_INK_INCREASED : DIM_INK);

/**
 * A line's style at `distance` lines from the focus: `{ opacity, scale }`. The focus keeps the
 * dim ink under its fill; a hovered line is full ink; other lines are slightly smaller unless
 * Reduce Motion, Increase Contrast or browsing (a manual scroll) ask for a plain list.
 */
function lineStyle(distance, { increasedContrast = false, reduceMotion = false, browsing = false, hovered = false } = {}) {
  const dim = dimInk(increasedContrast);
  if (distance === 0) return { opacity: dim, scale: 1 };
  const plain = reduceMotion || increasedContrast || browsing;
  return { opacity: hovered ? 1 : dim, scale: plain ? 1 : OTHER_LINE_SCALE };
}

/** Lines below the focus follow 35 ms apart, at most 0.25 s; lines above move at once. Seconds. */
function staggerDelay(index, focus, reduceMotion = false) {
  return reduceMotion ? 0 : Math.min(0.25, Math.max(0, index - Math.max(0, focus)) * 0.035);
}

/**
 * The scroll position that puts a line whose top is `lineTop` at the anchor of a `height` list. When
 * something lies over the list's foot, so only its first `clear` pixels show (a phone held sideways runs
 * the list on under its bar), a line `lineHeight` tall that would run on under it is lifted to end
 * there, and one taller than that shows from its top. With nothing over the list the anchor holds.
 */
function anchorScroll(lineTop, height, anchor = ANCHOR, lineHeight = 0, clear = height) {
  const anchored = Math.max(0, lineTop - height * anchor);
  return clear < height ? Math.max(anchored, Math.min(lineTop, lineTop + lineHeight - clear)) : anchored;
}

/**
 * The row the list is placed by: the focus row, or, when that row is not drawn (watching hides the
 * rows of stretches nobody sings), the nearest drawn row before it, so the list stays on the line
 * just sung. -1 when none is drawn up to the focus: the list rests at its top. `shown(index)`
 * says whether a row is drawn.
 */
function anchorRow(focus, shown) {
  for (let i = focus; i >= 0; i--) if (shown(i)) return i;
  return -1;
}

// Watching (both on a computer and a phone), what a listener sees of the cheers: the band along
// the bottom, the cheers under each lyric line, or both. Kept in the browser; the band alone by
// default, as before. Both off would leave nothing to follow, so that falls back to the default.
const CUE_DISPLAY_DEFAULT = Object.freeze({ band: true, below: false });
function cueDisplay(saved) {
  const value = saved && typeof saved === 'object' ? saved : {};
  const display = { band: value.band !== false, below: value.below === true };
  return display.band || display.below ? display : { ...CUE_DISPLAY_DEFAULT };
}

/**
 * Whether a row is drawn while watching: every lyric line and every cheer of a chart without
 * lyrics; a stretch nobody sings only when cheers are shown under the lines and it holds one
 * (`cues`: how many MIX, calls and notes it holds).
 */
function shownWhileWatching(kind, cues, below) {
  if (kind !== 'gap') return true;
  return below === true && cues > 0;
}

// Phones (the web editor's watching layout for a phone): 上一句 / 下一句 and 重复这一段 move along the
// list's rows, starting a little early so there is time to get ready; what a phone opens on.
const STEP_LEAD = 1.5;
const STEP_SLACK = 0.25;
const CUE_KINDS = ['mix', 'call', 'note'];

/**
 * The rows 上一句 / 下一句 step through: every lyric line and every cheer of a chart without lyrics,
 * and a stretch nobody sings when it holds a MIX, call or note. `rows` as the editor builds them
 * (`{ kind, start, events: [{ event }] }`); the answer keeps their order.
 */
function stepRows(rows) {
  return rows.filter(row => row && (row.kind !== 'gap' || (row.events || []).some(item => item && item.event && CUE_KINDS.includes(item.event.kind))));
}

/**
 * Where each row is practised from: its start less `lead`, not before 0; where that would not come after
 * the row before (rows near the song's start would all begin at 0), as far after it as the rows are apart.
 * `starts` sorted.
 */
function stepStarts(starts, lead = STEP_LEAD) {
  const out = [];
  starts.forEach((start, i) => {
    const own = Math.max(0, start - lead);
    const before = i ? out[i - 1] : -Infinity;
    out.push(own > before || !finite(starts[i - 1]) ? own : Math.round((before + (start - starts[i - 1])) * 1000) / 1000);
  });
  return out;
}

/**
 * The row being practised at `position`: the last whose early start (`stepStarts`) has come, or -1.
 * `starts` sorted. A seek may land a little short (`STEP_SLACK`), but never as far as half the way back
 * to the row before, so rows close together are each reached.
 */
function stepIndex(starts, position, lead = STEP_LEAD) {
  const t = finite(position) ? position : 0;
  const early = stepStarts(starts, lead);
  let index = -1, previous = -Infinity;
  for (let i = 0; i < early.length; i++) {
    if (!finite(early[i])) continue;
    const slack = Math.min(STEP_SLACK, (early[i] - previous) / 2);
    if (early[i] <= t + slack) index = i;
    previous = early[i];
  }
  return index;
}

/**
 * Where 上一句 (`direction` < 0) or 下一句 (> 0) goes: a row's early start (`stepStarts`), or null when
 * there is no next row. 上一句 a while (`restart` s) into a row goes back to that row's own start; before
 * the first row it goes to 0. Rows starting together count once.
 */
function stepTarget(starts, position, direction, { lead = STEP_LEAD, restart = 2 } = {}) {
  const sorted = starts.filter(finite).slice().sort((a, b) => a - b);
  const unique = [];
  for (const start of sorted) if (!unique.length || start - unique[unique.length - 1] > 0.05) unique.push(start);
  if (!unique.length) return null;
  const early = stepStarts(unique, lead);
  const t = finite(position) ? position : 0;
  const current = stepIndex(unique, t, lead);
  let next;
  if (direction > 0) next = current + 1;
  else next = current >= 0 && t - early[current] > restart ? current : current - 1;
  if (next >= unique.length) return null;
  return next < 0 ? 0 : early[next];
}

/**
 * 重复这一段: the stretch that plays again and again for the row at `index` of `rows` (`{ start, end? }`,
 * sorted): from its start less `lead` to its end (else the next row's start, else the song's end),
 * never shorter than 1 s past its start; null without such a row.
 */
function loopSpan(rows, index, songDuration = 0, { lead = STEP_LEAD } = {}) {
  const row = rows[index];
  if (!row || !finite(row.start)) return null;
  const next = rows.slice(index + 1).find(other => other && finite(other.start) && other.start > row.start);
  let end = finite(row.end) && row.end > row.start ? row.end : next ? next.start : songDuration > row.start ? songDuration : row.start + 4;
  end = Math.max(end, row.start + 1);
  if (songDuration > 0) end = Math.min(end, Math.max(songDuration, row.start + 1));
  return { start: Math.max(0, row.start - lead), end };
}

/**
 * What the page opens in. Only on a phone (`phone`) does it differ from the computer, which keeps its
 * own rules (null: leave as it is). A draft brought from Liveglow opens for making; a link from the
 * library for watching; otherwise the mode the visitor last chose in this tab (`stored`), then watching
 * when the draft holds anything (`hasContent`), and an empty draft offers its two ways in ('empty').
 */
function entryMode({ phone = false, handoff = false, community = false, stored = null, hasContent = false } = {}) {
  if (!phone) return null;
  if (handoff) return 'edit';
  if (community) return 'watch';
  if (stored === 'edit' || stored === 'watch') return stored;
  return hasContent ? 'watch' : 'empty';
}

/** After a manual scroll the list stays put this long; the next line change brings it back. */
function resumesFollowing(lastManualScroll, now) {
  return !(now - lastManualScroll <= MANUAL_SCROLL_HOLD);
}

/**
 * Liveglow's list spring (mass 1, stiffness 140, damping 24: critically damped, no bounce) as a
 * CSS `linear()` easing with its settling duration in milliseconds.
 */
function springEasing({ stiffness = 140, damping = 24, mass = 1, samples = 32 } = {}) {
  const omega = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const at = t => {
    if (zeta >= 1) return 1 - (1 + omega * t) * Math.exp(-omega * t);
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + (zeta * omega / wd) * Math.sin(wd * t));
  };
  let duration = 0.1;
  while (duration < 3 && Math.abs(1 - at(duration)) > 0.001) duration += 0.01;
  const points = [];
  for (let i = 0; i <= samples; i++) points.push(Number(at(duration * i / samples).toFixed(4)));
  points[points.length - 1] = 1;
  return { easing: `linear(${points.join(', ')})`, duration: Math.round(duration * 1000) };
}

// Ported from Liveglow public/js/stage/cheer-band.js (same author).
var KANJI = /^(?:[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3005-\u3007\u30F5\u30F6]|[\uD840-\uD87F][\uDC00-\uDFFF])$/;
var KANA = /^[\u3041-\u3096\u309D-\u309F\u30A1-\u30FA\u30FC-\u30FF]$/;

function hiragana(text) {
  return String(text).replace(/[\u30A1-\u30F6]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0x60); });
}

// The reading is lined up without a regex built from file data: a pattern such as
// `^A(.+?)B(.+?)…Z$` backtracks exponentially when a long word's reading does not fit (12 kanji
// runs take seconds). `anchors` are the word's kana (one more than its kanji runs; empty where
// nothing sits between); each kanji run reads at least one kana. The answer is the one that
// pattern would find, each run as short as still lets the rest fit: from the end, the latest start
// each anchor can take with everything after it fitting; then from the front, each anchor at its
// first occurrence after one kana for the run before it. Nil when the reading does not fit.
// String indices count characters here because the reading and anchors are BMP kana only.
function rubyAlign(anchors, reading) {
  var last = anchors.length - 1, n = reading.length;
  if (reading.slice(0, anchors[0].length) !== anchors[0]) return null;
  if (last === 0) return anchors[0].length === n ? [] : null;
  var latest = [];
  var tail = n - anchors[last].length;
  latest[last] = tail >= 0 && reading.slice(tail) === anchors[last] ? tail : -1;
  for (var i = last - 1; i >= 1; i--) {
    var bound = latest[i + 1] - 1 - anchors[i].length;
    latest[i] = latest[i + 1] < 0 || bound < 0 ? -1 : reading.lastIndexOf(anchors[i], bound);
  }
  var at = anchors[0].length, rubies = [];
  if (latest[1] < at + 1) return null;
  for (var j = 1; j <= last; j++) {
    var start = j === last ? latest[last] : reading.indexOf(anchors[j], at + 1);
    rubies.push(reading.slice(at, start));
    at = start + anchors[j].length;
  }
  return rubies;
}

function rubySegments(word, kana) {
  var chars = Array.from(word);
  if (!kana || !chars.some(function (ch) { return KANJI.test(ch); })) return [{ base: word, ruby: null }];
  var runs = [], slot = false;
  chars.forEach(function (ch) {
    if (ch === '{') slot = true;
    var kind = slot ? 'other' : KANJI.test(ch) ? 'kanji' : KANA.test(ch) ? 'kana' : 'other';
    if (ch === '}') slot = false;
    if (runs.length && runs[runs.length - 1].kind === kind) runs[runs.length - 1].text += ch; else runs.push({ kind: kind, text: ch });
  });
  var reading = Array.from(hiragana(String(kana).replace(/\{[^}]*\}/g, ''))).filter(function (ch) { return KANA.test(ch); }).join('');
  var anchors = [''];
  runs.forEach(function (run) {
    if (run.kind === 'kanji') anchors.push('');
    else if (run.kind === 'kana') anchors[anchors.length - 1] += hiragana(run.text);
  });
  var rubies = rubyAlign(anchors, reading);
  if (!rubies) return [{ base: word, ruby: kana }];
  var segments = [], group = 0;
  runs.forEach(function (run) {
    if (run.kind === 'kanji') { segments.push({ base: run.text, ruby: rubies[group] }); group += 1; }
    else if (segments.length && segments[segments.length - 1].ruby === null) segments[segments.length - 1].base += run.text;
    else segments.push({ base: run.text, ruby: null });
  });
  return segments;
}

// A word for the layers shown, as CheerRuby.column: with the text off the main row
// is the kana (or the romaji alone); a missing reading falls back to the written word.
function rubyColumn(word, kana, romaji, scripts) {
  kana = kana || null; romaji = romaji || null;
  var under = scripts.romaji && (scripts.original || scripts.kana) ? romaji : null;
  if (scripts.original) return { segments: scripts.kana ? rubySegments(word, kana) : [{ base: word, ruby: null }], romaji: under };
  if (scripts.kana) return { segments: [{ base: kana || word, ruby: null }], romaji: under };
  return { segments: [{ base: romaji || word, ruby: null }], romaji: null };
}

/**
 * A phone's "⋯" menu as a sheet rising from the bottom, never over the player (YouTube's terms: nothing
 * drawn over any part of it). `frame` is the player's box, or null when none shows. Beside a player in
 * landscape the sheet keeps to the other side; above it, the sheet stops `gap` below its foot. Returns
 * { left, right, maxHeight } in CSS pixels (the sheet sits on the bottom edge), or null when the room
 * left is under `least` high, so the caller places it as an ordinary menu.
 */
function sheetBox(viewport, frame, { gap = 8, least = 160 } = {}) {
  var width = viewport.width, height = viewport.height;
  var box = { left: 0, right: 0, maxHeight: height - 6 * gap };
  var shown = frame && frame.width > 0 && frame.height > 0 && frame.bottom > 0 && frame.top < height && frame.right > 0 && frame.left < width;
  if (shown) {
    var leftRoom = frame.left, rightRoom = width - frame.right;
    if (Math.max(leftRoom, rightRoom) < 240) box.maxHeight = height - frame.bottom - gap;
    else if (rightRoom >= leftRoom) box.left = frame.right + gap;
    else box.right = width - frame.left + gap;
  }
  box.maxHeight = Math.floor(box.maxHeight);
  return box.maxHeight >= least ? box : null;
}

/** A placement accepts 24 px of drift. A recording that crossed the threshold resumes inside the key. */
function stickWillCancel(rect, x, y, pendingPlace, cancelling) {
  const outside = Math.max(rect.left - x, x - rect.right, rect.top - y, y - rect.bottom);
  if (pendingPlace) return outside > 24;
  return cancelling ? outside > 0 : outside >= 24;
}

/** Replay running spans. Undo only a selection made by the cancelled finger. If a later
 * finger took over, it must also skip this selection should that finger be cancelled next.
 * The page's selection can be empty while the editor still has a member for MIX.
 */
function resumeSticks(remaining, cancelled, selection) {
  const recordings = [...remaining].filter(held => !held.pendingPlace);
  const chose = snapshot => cancelled.previousSelection && snapshot?.id === cancelled.selectionId;
  return {
    recordings,
    selection: chose(selection) ? cancelled.previousSelection : selection,
    successor: recordings.find(held => chose(held.previousSelection)),
  };
}

/** Label an instrumental stretch, including gaps whose boundaries are still unknown. */
/** Where a gap row sits among `lineCount` lyric lines: 'intro', 'interlude' or 'outro'. */
function gapKind(row, lineCount) {
  return row.before === 0 ? 'intro' : row.before >= lineCount ? 'outro' : 'interlude';
}
function gapLabel(row, lineCount) {
  const name = { intro: '前奏', outro: '尾奏', interlude: '间奏' }[gapKind(row, lineCount)];
  if (!Number.isFinite(row.start) || !Number.isFinite(row.end)) return name;
  return `${name} · ${Math.round(Math.max(0, row.end - row.start))} 秒`;
}

module.exports = {
  rubyColumn, rubySegments, gapLabel, gapKind,
  FOCUS_LEAD, ANCHOR, MANUAL_SCROLL_HOLD, DIM_INK, DIM_INK_INCREASED, OTHER_LINE_SCALE,
  focusIndex, clockTime, secondsUntilFocusChange, sweep, sweepProgress, litWidth, brightness, feather, fillInks, wordRanges, cueWordRanges, cueFill, cueInks, dimInk, lineStyle, staggerDelay,
  anchorScroll, anchorRow, CUE_DISPLAY_DEFAULT, cueDisplay, shownWhileWatching, resumesFollowing, springEasing,
  STEP_LEAD, stepRows, stepStarts, stepIndex, stepTarget, loopSpan, entryMode, sheetBox, stickWillCancel, resumeSticks,
};
