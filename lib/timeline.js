'use strict';
const { rowView, sortedEvents } = require('./cheer'),
  { firstAfter, prefixMax, overlapping, nextStart, LINE_LEAD } = require('./suggest');
const CUE_KINDS = Object.freeze(['mix', 'call', 'note']);
/** Sorted by start. At a shared boundary the new event alone is active. */ function activeAt(
  events,
  time,
  ends = null
) {
  const out = [];
  for (let i = ends ? firstAfter(ends, time) : 0; i < events.length && events[i].start <= time; i++)
    if (time < events[i].end) out.push(events[i]);
  return out;
}
/** Index only previewable cues so a seek can skip a long sequence of singer changes. */
const canPreview = (event, practice) => CUE_KINDS.includes(event.kind) && (practice || event.kind !== 'note');
const windowFor = rowView(['start', 'end', 'kind'], (events, fixed) => {
  const sorted = sortedEvents(events);
  if (!fixed || !sorted.every(e => Number.isFinite(e.start) && Number.isFinite(e.end))) return { sorted };
  const preview = practice => {
    const cues = sorted.filter(event => canPreview(event, practice)),
      starts = cues.map(event => event.start);
    return time => cues[firstAfter(starts, time)];
  };
  return { sorted, ends: prefixMax(sorted, 'end'), watch: preview(false), practice: preview(true) };
});
function bandWindow(events, time, practice) {
  const view = windowFor(events),
    active = activeAt(view.sorted, time, view.ends),
    preview = practice ? view.practice : view.watch;
  const next =
    preview && Number.isFinite(time) ? preview(time) : view.sorted.find(e => e.start > time && canPreview(e, practice));
  return next ? { active, next } : { active };
}
/** Lines and empty stretches arrive in time order. Events and suggestions need not. */
function timelineRows(lines, events, ghosts, duration, gaps = []) {
  if (!lines.length) {
    const rows = events.map(item => ({ kind: 'event', start: item.at, events: [item], ghosts: [] }));
    for (const ghost of ghosts) rows.push({ kind: 'event', start: ghost.at, events: [], ghosts: [ghost] });
    return rows.sort((a, b) => a.start - b.start);
  }
  const main = lines.map((line, i) => ({
    kind: 'line',
    line,
    lineIndex: i,
    start: line.start,
    events: [],
    ghosts: [],
    end: Number.isFinite(line.end) ? line.end : (lines[i + 1]?.start ?? duration),
  }));
  const between = [],
    gap = before =>
      (between[before] ??= {
        kind: 'gap',
        before,
        start: before ? main[before - 1].end : 0,
        end: lines[before]?.start ?? duration,
        events: [],
        ghosts: [],
      });
  const thresholds = lines.map(line => line.start - LINE_LEAD); // Adding the lead to the tap instead rounds differently at ties.
  function row(at) {
    const i = firstAfter(thresholds, at) - 1;
    if (i < 0) return gap(0);
    return at <= main[i].end + 0.05 || (i === lines.length - 1 && !Number.isFinite(lines[i].end))
      ? main[i]
      : gap(i + 1);
  }
  for (const item of events) row(item.at).events.push(item);
  for (const ghost of ghosts) row(ghost.at).ghosts.push(ghost);
  let before = 0; // An occupied gap owns its times. Only the first empty stretch names an unoccupied gap.
  for (const { start, end } of gaps) {
    while (before < lines.length && lines[before].start < end - 0.05) before++;
    if (!between[before]) Object.assign(gap(before), { named: true, start, end });
  }
  const rows = [],
    byTime = (a, b) => a.at - b.at;
  for (let i = 0; i <= main.length; i++) {
    if (between[i]) rows.push(between[i]);
    if (main[i]) rows.push(main[i]);
  }
  for (const row of rows) if (row.events.length > 1) row.events.sort(byTime);
  return rows;
}
/** Visit only lines that can overlap a part. Equal overlaps keep the first part in file order. */
function lineSingers(lines, events, playbackTime) {
  const singers = [];
  if (!lines.length) return singers;
  const visit = overlapping(lines, (line, i) =>
      Number.isFinite(line.end) ? line.end : (lines[i + 1]?.start ?? line.start + 4)
    ),
    longest = new Float64Array(lines.length);
  for (const part of events) {
    if (part.kind !== 'part') continue;
    visit(playbackTime(part.start), playbackTime(part.end), (i, seconds) => {
      if (seconds > longest[i]) {
        longest[i] = seconds;
        singers[i] = part.members;
      }
    });
  }
  return singers;
}
module.exports = {
  CUE_KINDS,
  firstAfter,
  prefixMax,
  overlapping,
  nextStart,
  activeAt,
  bandWindow,
  timelineRows,
  lineSingers,
};
