'use strict'; // Lyrics sweep continuously. Cheer words light in sync with the band. Times are seconds.
const suggest = require('./suggest'),
  { CUE_KINDS, firstAfter, prefixMax } = require('./timeline');
const FOCUS_LEAD = 0.3,
  ANCHOR = 0.3,
  MANUAL_SCROLL_HOLD = 4;
const finite = Number.isFinite,
  atTime = time => (finite(time) ? time : 0);
/** A gap can predate its preceding row. Prefix maxima preserve the first-future-row stopping rule. */
function focusStarts(rows) {
  // Find the last reached row even across gaps. A suffix is all future iff its earliest start is in the future.
  const earliest = rows.map(row => row.start);
  for (let i = earliest.length - 2; i >= 0; i--) earliest[i] = Math.min(earliest[i], earliest[i + 1]);
  let list, stops, early, ordered;
  const starts = () => (list ??= stepRows(rows)).map(row => row.start),
    step = (time, direction) => jump((stops ??= practiceStops(starts())), time, direction);
  function loop(position, duration, endOf) {
    if (!early) {
      // Keep simultaneous rows in display order. Only distinct ordered stops support binary search.
      early = stepStarts(starts());
      ordered = early.every((t, i) => finite(t) && (!i || t > early[i - 1]));
    }
    const index = Math.max(0, reachedStep(early, atTime(position), ordered));
    return loopSpan(list, index, duration, { endOf });
  }
  return { times: prefixMax(rows, 'start'), recordingAt: pos => firstAfter(earliest, pos + 0.02) - 1, step, loop };
}
/** Last reached line in a list of starts or its prepared focusStarts index, or -1. */
const focusIndex = (starts, position, lead = FOCUS_LEAD) =>
  firstAfter(starts.times ?? prefixMax(starts), atTime(position) + lead) - 1;
/** Stop the clock at the end of the song even when its video runs on. */
const clockTime = (position, length) =>
  finite(length) && length > 0 ? Math.min(atTime(position), length) : atTime(position);
/** Without word timing, sweep to the next line or cap the final line at the song end. */ function sweep(
  lines,
  index,
  songDuration = 0
) {
  const line = lines[index];
  if (!line || !finite(line.start)) return null;
  let end = lines[index + 1]?.start;
  if (!(end > line.start)) {
    const span = finite(line.end) && line.end > line.start ? line.end - line.start : 4.8;
    end = Math.min(songDuration > 0 ? songDuration : line.start + 4, line.start + Math.min(12, Math.max(0.45, span)));
  }
  return { start: line.start - 0.02, span: Math.max(0.75, end - line.start) };
}
/** A sweep's progress at `time`, eased (smoothstep), 0–1. */ function sweepProgress(lineSweep, time) {
  if (!lineSweep) return 0;
  const linear = Math.min(1, Math.max(0, (time - lineSweep.start) / lineSweep.span));
  return linear * linear * (3 - 2 * linear);
}
/** Cumulative positions in reading order, including across line wraps. */
function characterEdges(widths) {
  const edges = [0];
  widths.forEach(width => edges.push(edges.at(-1) + Math.max(0, width)));
  return edges;
}
// A seek can skip a word only after both its start and its finite end, including a zero-length word.
const wordFinishes = words =>
  words?.every(w => finite(w.start))
    ? prefixMax(words.map(w => (finite(w.end) ? Math.max(w.start, w.end) : w.start)))
    : null;
/** A measured line reuses its character edges for the entire sweep. */
function litWidth(widths, time, { words, lineSweep, edges = characterEdges(widths), finishes } = {}) {
  if (!words?.length) return sweepProgress(lineSweep, time) * edges.at(-1);
  const i = finishes ? firstAfter(finishes, time) : 0;
  if (i === words.length) return edges[words[i - 1].to];
  let last = i ? words[i - 1].to : 0;
  for (const { start, end, from, to } of i ? [words[i]] : words) {
    if (!(time >= start)) break;
    if (finite(end) && time < end) return edges[from] + ((edges[to] - edges[from]) * (time - start)) / (end - start);
    last = to;
  }
  return edges[last];
}
/** A character's ink from dim (0) to full (1): a soft edge `feather` wide leads the fill. */
const brightness = (left, lit, feather) =>
  feather > 0 ? Math.min(1, Math.max(0, (lit - left) / feather)) : Number(lit > left);
/** The soft edge that leads a fill: 0.9 of the size of the text it runs along. */ const feather = size => size * 0.9;
const ink = (x, lit, feather) => Math.round(brightness(x, lit, feather) * 50) / 50;
/** Quantize the soft edge in steps of 1/50 so tiny changes need no repaint. */
function fillInks(fill, time, lit = litWidth(fill.widths, time, fill)) {
  const left = fill.edges ?? fill.along;
  return fill.widths.map((_, i) => ink(left[i], lit, fill.feather));
}
/** Visit the moving edge in either direction. The first frame and motion preference changes need a full pass. */
function visitInks({ widths, edges, feather, edge }, next, count, visit) {
  let from = 0,
    to = count;
  if (finite(edge) && finite(next)) {
    const lo = Math.min(edge, next),
      hi = Math.max(edge, next);
    if (widths) {
      from = Math.min(count, firstAfter(edges, lo));
      to = Math.min(count, firstAfter(edges, hi));
      while (from && ink(edges[from - 1], lo, feather) < 1) from--; // Include the dim side of the earlier edge, even at tied widths.
    } else {
      from = lo;
      to = hi;
    }
  }
  const fixed = typeof next === 'boolean' ? Number(next) : null;
  for (let i = from; i < to; i++) visit(i, fixed ?? (widths ? ink(edges[i], next, feather) : Number(i < next)));
}
/** Convert character counts to half-open ranges. Missing ends run to the next start or the end of the row. */ function wordRanges(
  words,
  end
) {
  let to = 0;
  return words.map((word, i) => {
    const from = to;
    to += word.count;
    const until = finite(word.end) ? word.end : i + 1 < words.length ? words[i + 1].start : end;
    return { start: word.start, end: until, from, to };
  });
}
/** Keep spaces with the next word and trailing punctuation with the last. Only split at character boundaries. */
function cueWordRanges(chars, cue) {
  const { words, steps, start, end } = cue,
    whole = () => [{ start, end, from: 0, to: chars.length }];
  if (!Array.isArray(words) || !words.length || !Array.isArray(steps) || steps.length !== words.length) return whole();
  const text = chars.join(''),
    timed = [];
  let at = 0,
    boundary = 0,
    to = 0;
  for (const [i, word] of words.entries()) {
    const found = text.indexOf(word, at);
    if (found < 0) return whole();
    const from = to;
    at = i + 1 === words.length ? text.length : found + word.length;
    while (boundary < at) boundary += chars[to++].length;
    if (boundary !== at) return whole();
    timed.push({ start: steps[i], count: to - from });
  }
  return wordRanges(timed, end);
}
const stepTimes = words => words.map(word => word.start);
function cueFill(chars, cue) {
  const words = cueWordRanges(chars, cue);
  return { words, steps: stepTimes(words) };
}
/** The band and the list share activeWord, including at exact word boundaries. */ function litCharacters(
  { words, steps },
  time
) {
  const active = suggest.activeWord(steps ?? stepTimes(words), 0, time);
  return active === null ? 0 : words[active].to;
}
const cueInks = (fill, time, lit = litCharacters(fill, time)) =>
  Array(fill.words.at(-1)?.to ?? 0)
    .fill(0)
    .fill(1, 0, lit);
/** Lines below the focus follow 35 ms apart, at most 0.25 s; lines above move at once. Seconds. */
const staggerDelay = (index, focus, reduceMotion = false) =>
  reduceMotion ? 0 : Math.min(0.25, Math.max(0, index - Math.max(0, focus)) * 0.035);
/** If the player covers the foot of the list, lift the row just enough to fit, keeping its top visible. */
function anchorScroll(lineTop, height, anchor = ANCHOR, lineHeight = 0, clear = height) {
  const anchored = Math.max(0, lineTop - height * anchor);
  return clear < height ? Math.max(anchored, Math.min(lineTop, lineTop + lineHeight - clear)) : anchored;
}
/** Hidden interludes stay on the last visible row. With none, -1 places the list at the top. */ function anchorRow(
  focus,
  shown
) {
  for (let i = focus; i >= 0; i--) if (shown(i)) return i;
  return -1;
}
const CUE_DISPLAY_DEFAULT = Object.freeze({ band: true, below: false }); // Keep a way to follow each cue despite bad saved settings.
function displayOptions(defaults, saved) {
  // Ignore unknown options and require at least one visible row.
  const result = { ...defaults };
  if (saved && typeof saved === 'object')
    for (const key of Object.keys(result)) {
      const value = saved[key];
      if (typeof value === 'boolean') result[key] = value;
    }
  return Object.values(result).some(Boolean) ? result : { ...defaults };
}
const cueDisplay = saved => displayOptions(CUE_DISPLAY_DEFAULT, saved),
  mixDisplay = saved => displayOptions({ original: true, kana: false, romaji: false }, saved);
/** An instrumental gap is visible only when it has cheers to show below the line. */
const shownWhileWatching = (kind, cues, below) => kind !== 'gap' || (below === true && cues > 0);
const STEP_LEAD = 1.5,
  STEP_SLACK = 0.25; // Phone practice starts a little before each row to give the singer time to prepare.
/** Practise every lyric and stand-alone cheer. Include a gap only when it holds a cue. */ const stepRows = rows =>
  rows.filter(row => row && (row.kind !== 'gap' || row.events?.some(item => CUE_KINDS.includes(item?.event?.kind))));
/** When clamping a lead-in to zero would collapse two starts, keep their original spacing. */ function stepStarts(
  starts,
  lead = STEP_LEAD
) {
  const out = [];
  starts.forEach((start, i) => {
    const own = Math.max(0, start - lead),
      before = i ? out[i - 1] : -Infinity;
    out.push(
      own > before || !finite(starts[i - 1]) ? own : Math.round((before + (start - starts[i - 1])) * 1000) / 1000
    );
  });
  return out;
}
/** Last practice row reached, or -1. Input starts are sorted. */
const stepIndex = (starts, position, lead = STEP_LEAD) => reachedStep(stepStarts(starts, lead), atTime(position));
/** A seek may land short, but never count more than halfway back to the previous row. */
function reachedStep(early, t, ordered = false) {
  // For distinct ordered stops, only the first future stop can be within half the preceding distance.
  let index = ordered ? firstAfter(early, t) - 1 : -1,
    previous = index >= 0 ? early[index] : -Infinity;
  for (let i = index + 1; i < early.length; i++) {
    if (!finite(early[i])) continue;
    if (early[i] <= t + Math.min(STEP_SLACK, (early[i] - previous) / 2)) index = i;
    if (ordered) break;
    previous = early[i];
  }
  return index;
}
function practiceStops(starts, lead = STEP_LEAD) {
  const unique = [],
    sorted = starts.filter(finite).sort((a, b) => a - b);
  for (const start of sorted) if (!unique.length || start - unique.at(-1) > 0.05) unique.push(start);
  return stepStarts(unique, lead);
}
/** Previous restarts the current row after the delay. Next ends at the last distinct stop. */ function jump(
  early,
  position,
  direction,
  restart = 2
) {
  if (!early.length) return null;
  const t = atTime(position),
    current = reachedStep(early, t, true);
  if (direction > 0) return early[current + 1] ?? null;
  if (current >= 0 && t - early[current] > restart) return early[current];
  return current > 0 ? early[current - 1] : 0;
}
const stepTarget = (starts, position, direction, { lead, restart } = {}) =>
  jump(practiceStops(starts, lead), position, direction, restart);
/** Repeat from the lead-in until the row ends, with at least one second past its actual start. */
function loopSpan(rows, index, songDuration = 0, { lead = STEP_LEAD, endOf = row => row.end } = {}) {
  const row = rows[index];
  if (!row || !finite(row.start)) return null;
  let edge = endOf(row);
  if (!finite(edge) || edge <= row.start) {
    edge = songDuration > row.start ? songDuration : row.start + 4;
    for (let i = Number(index + 1); i < rows.length; i++) {
      // Convert the slice offset even for a string key.
      const start = rows[i]?.start;
      if (finite(start) && start > row.start) {
        edge = start;
        break;
      }
    }
  }
  return {
    start: Math.max(0, row.start - lead),
    end: Math.max(row.start + 1, songDuration > 0 ? Math.min(edge, songDuration) : edge),
  };
}
/** Phone handoffs open for editing and library links for watching. Desktop chooses its own mode. */
function entryMode({ phone = false, handoff = false, community = false, stored = null, hasContent = false } = {}) {
  if (!phone) return null;
  if (handoff) return 'edit';
  if (community) return 'watch';
  return stored === 'edit' || stored === 'watch' ? stored : hasContent ? 'watch' : 'empty';
}
/** After a manual scroll the list stays put this long; the next line change brings it back. */
const resumesFollowing = (lastManualScroll, now) => !(now - lastManualScroll <= MANUAL_SCROLL_HOLD);
/** Liveglow's critically damped spring, sampled for CSS linear() with a duration in milliseconds. */ function springEasing() {
  const omega = Math.sqrt(140),
    samples = 32,
    at = t => 1 - (1 + omega * t) * Math.exp(-omega * t);
  let duration = 0.1;
  while (duration < 3 && Math.abs(1 - at(duration)) > 0.001) duration += 0.01;
  const points = Array.from({ length: samples }, (_, i) => Number(at((duration * i) / samples).toFixed(4))).concat(1);
  return { easing: `linear(${points.join(', ')})`, duration: Math.round(duration * 1000) };
}
// Ported from Liveglow public/js/stage/cheer-band.js (same author).
var KANJI = /^(?:[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3005-\u3007\u30F5\u30F6]|[\uD840-\uD87F][\uDC00-\uDFFF])$/;
var KANA = /^[\u3041-\u3096\u309D-\u309F\u30A1-\u30FA\u30FC-\u30FF]$/;
const hiragana = text => String(text).replace(/[\u30A1-\u30F6]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60));
// Fix the kana at both ends and reserve at least one kana per kanji run. BMP offsets count characters.
// The earliest interior match leaves every later anchor available, giving the shortest compatible readings.
function rubyAlign(anchors, reading) {
  const last = anchors.length - 1;
  if (!last) return reading === anchors[0] ? [] : null;
  if (!reading.startsWith(anchors[0]) || !reading.endsWith(anchors[last])) return null;
  const rubies = [],
    tail = reading.length - anchors[last].length;
  let at = anchors[0].length;
  for (let i = 1; i <= last; i++) {
    const start = i === last ? tail : reading.indexOf(anchors[i], at + 1);
    if (start <= at) return null;
    rubies.push(reading.slice(at, start));
    at = start + anchors[i].length;
  }
  return rubies;
}
function rubySegments(word, kana) {
  const chars = Array.from(word);
  if (!kana || !chars.some(ch => KANJI.test(ch))) return [{ base: word, ruby: null }];
  const segments = [],
    anchors = [''];
  let slot = false;
  for (const ch of chars) {
    if (ch === '{') slot = true;
    const kanji = !slot && KANJI.test(ch),
      last = segments.at(-1);
    if (last && kanji === (last.ruby !== null)) last.base += ch;
    else {
      segments.push({ base: ch, ruby: kanji ? '' : null });
      if (kanji) anchors.push('');
    }
    if (!kanji && !slot && KANA.test(ch)) anchors[anchors.length - 1] += ch;
    if (ch === '}') slot = false;
  }
  const reading = Array.from(hiragana(String(kana).replace(/\{[^}]*\}/g, '')))
    .filter(ch => KANA.test(ch))
    .join('');
  const rubies = rubyAlign(anchors.map(hiragana), reading);
  if (!rubies) return [{ base: word, ruby: kana }];
  let group = 0;
  for (const run of segments) if (run.ruby !== null) run.ruby = rubies[group++];
  return segments;
}
/** With original text hidden, show kana or romaji on the main row. Missing readings fall back to the word. */
function rubyColumn(word, kana, romaji, scripts) {
  const base = scripts.original ? word : (scripts.kana ? kana : romaji) || word;
  const segments = scripts.original && scripts.kana ? rubySegments(word, kana) : [{ base, ruby: null }];
  return { segments, romaji: scripts.romaji && (scripts.original || scripts.kana) ? romaji || null : null };
}
/** Never cover the YouTube player. Use the larger side or the space below, returning null for a regular menu if too short. */
function sheetBox(viewport, frame, { gap = 8, least = 160 } = {}) {
  var width = viewport.width,
    height = viewport.height,
    box = { left: 0, right: 0, maxHeight: height - 6 * gap };
  var shown =
    frame &&
    frame.width > 0 &&
    frame.height > 0 &&
    frame.bottom > 0 &&
    frame.top < height &&
    frame.right > 0 &&
    frame.left < width;
  if (shown) {
    var leftRoom = frame.left,
      rightRoom = width - frame.right;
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
  return pendingPlace ? outside > 24 : cancelling ? outside > 0 : outside >= 24;
}
function resumeSticks(remaining, cancelled, selection) {
  // Cancel detaches undo from the next press. MIX may retain a member after deselection.
  const recordings = [...remaining].filter(held => !held.pendingPlace);
  const chose = snapshot => cancelled.previousSelection && snapshot?.id === cancelled.selectionId;
  return {
    recordings,
    selection: chose(selection) ? cancelled.previousSelection : selection,
    successor: recordings.find(held => chose(held.previousSelection)),
  };
}
/** Where a gap row sits among `lineCount` lyric lines: 'intro', 'interlude' or 'outro'. */
const gapKind = (row, lineCount) => (row.before === 0 ? 'intro' : row.before >= lineCount ? 'outro' : 'interlude');
/** Label an instrumental stretch, including gaps whose boundaries are still unknown. */ function gapLabel(
  row,
  lineCount
) {
  const name = { intro: '前奏', outro: '尾奏', interlude: '间奏' }[gapKind(row, lineCount)];
  return !Number.isFinite(row.start) || !Number.isFinite(row.end)
    ? name
    : `${name} · ${Math.round(Math.max(0, row.end - row.start))} 秒`;
}
module.exports = {
  rubyColumn,
  rubySegments,
  gapLabel,
  gapKind,
  FOCUS_LEAD,
  ANCHOR,
  MANUAL_SCROLL_HOLD,
  focusStarts,
  focusIndex,
  clockTime,
  sweep,
  sweepProgress,
  characterEdges,
  wordFinishes,
  litWidth,
  brightness,
  feather,
  fillInks,
  visitInks,
  wordRanges,
  cueWordRanges,
  cueFill,
  litCharacters,
  cueInks,
  staggerDelay,
  anchorScroll,
  anchorRow,
  CUE_DISPLAY_DEFAULT,
  cueDisplay,
  mixDisplay,
  shownWhileWatching,
  resumesFollowing,
  springEasing,
  STEP_LEAD,
  stepRows,
  stepStarts,
  stepIndex,
  stepTarget,
  loopSpan,
  entryMode,
  sheetBox,
  stickWillCancel,
  resumeSticks,
};
