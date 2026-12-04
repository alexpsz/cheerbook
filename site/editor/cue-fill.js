// The cheers written under a lyric row while watching (更多 → 观看时 → 歌词下方): one compact line per row,
// each cheer's words filling from the dim ink to the full ink as they are shouted, the way the lyric above
// them fills. The words and their times are the ones the band along the bottom marks (lib/editor.js's
// `bandItem`, through `watchCues`), so both light the same word at the same moment. app.js draws a row's
// line with `line()`, forgets the lines of a list it is about to redraw with `reset()`, and gives every
// frame's time to `update()`.
import { h, clear } from '/editor/dom.js';
import { splitInk, paintInk, settleInk } from '/editor/app-ink.js';
import { motionOptions } from '/editor/app-motion.js';

export function setupCueFill({ E, V, graphemes, memberColor, cheerTime, songBegun }) {
  // Every cheer with words in the list as drawn, sorted by start before the first frame reads them;
  // `lit` are the few whose text is split into characters: under way, or easing back to the dim ink.
  let entries = [], sorted = true;
  const lit = new Set();
  /** A cheer's words as one piece of text, in the dim ink. */
  const resting = text => h('span', { class: 'ink' }, text);

  /** The cheers under a row on one line: "MIX いち！にー！ · Call ハイ！". Hidden from screen readers: the row's name says them. */
  function line(cues) {
    return h('p', { class: 'cues', 'aria-hidden': 'true' }, cues.map(cue => {
      const color = memberColor(cue.members);
      const say = cue.text ? h('span', { class: 'say', lang: 'ja' }, resting(cue.text)) : null;
      if (say) { entries.push({ cue, start: cue.start, end: cue.end, say, fill: null, restore: 0 }); sorted = false; }
      return h('span', { class: 'cue', dataset: { kind: cue.kind }, style: color ? { '--member': color } : undefined },
        h('span', { class: 'kind' }, cue.label), say);
    }));
  }

  /** The list is about to be drawn again: its lines are gone, and what was waiting on them with it. */
  function reset() {
    for (const entry of lit) clearTimeout(entry.restore);
    lit.clear();
    entries = [];
    sorted = true;
  }

  /** A cheer starts (or the list was redrawn, or the song moved, inside one): split and measured once. */
  function begin(entry) {
    clearTimeout(entry.restore);
    entry.say.classList.remove('settling');
    lit.add(entry);
    const chars = graphemes(entry.cue.text);
    const ink = splitInk(entry.say, chars);
    entry.fill = { ...ink, ...V.cueFill(chars, entry.cue, ink) };
  }

  /** Eased back: one piece of text again. Only cheers being filled are kept as characters. */
  function rest(entry) {
    lit.delete(entry);
    entry.say.classList.remove('settling');
    clear(entry.say).append(resting(entry.cue.text));
  }

  /** A cheer is over (or the song moved out of it): it eases back to the dim ink, then rests. */
  function end(entry) {
    entry.fill = null;
    settleInk(entry.say);
    const wait = motionOptions('enter').duration;
    if (wait > 0) entry.restore = setTimeout(rest, wait + 50, entry);
    else rest(entry);
  }

  /** Every frame, with the song time the band is drawn for: what is under way there is under way here. */
  function update(song) {
    if (!entries.length) return;
    if (!sorted) { entries.sort((a, b) => a.start - b.start); sorted = true; }
    const time = cheerTime(song);
    const now = songBegun(song) ? E.activeAt(entries, time) : [];
    for (const entry of lit) if (entry.fill && !now.includes(entry)) end(entry);
    for (const entry of now) {
      if (!entry.fill) begin(entry);
      paintInk(entry.fill, true, V.fillInks, time);
    }
  }

  return { line, reset, update };
}
