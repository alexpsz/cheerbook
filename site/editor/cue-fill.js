// The cheers written under a lyric row while watching (更多 → 观看时 → 歌词下方): one compact line per row,
// each cheer's words filling from the dim ink to the full ink as they are shouted, the way the lyric above
// them fills. The words and their times are the ones the band along the bottom marks (lib/editor.js's
// `bandItem`, through `watchCues`), so both light the same word at the same moment. app.js draws a row's
// line with `line()`, forgets the lines of a list it is about to redraw with `reset()`, and gives every
// frame's time to `update()`.
import { h, clear } from '/editor/dom.js';
import { splitInk, writeInk, settleInk } from '/editor/app-ink.js';
import { motionOptions, reducedMotion } from '/editor/app-motion.js';

export function setupCueFill({ E, V, graphemes, memberColor, cheerTime }) {
  // Every cheer with words in the list as drawn, sorted by start before the first frame reads them;
  // `lit` are the few whose text is split into characters: under way, or easing back to the dim ink.
  let entries = [], sorted = true;
  const lit = new Set();

  /** The cheers under a row on one line: "MIX いち！にー！ · Call ハイ！". Hidden from screen readers: the row's name says them. */
  function line(cues) {
    return h('p', { class: 'cues', 'aria-hidden': 'true' }, cues.map(cue => {
      const color = memberColor(cue.members);
      const say = cue.text ? h('span', { class: 'say', lang: 'ja' }, h('span', { class: 'ink' }, cue.text)) : null;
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

  /** One piece of text again, in the dim ink: only cheers being filled are kept as characters. */
  function whole(entry) {
    clearTimeout(entry.restore);
    entry.restore = 0;
    entry.fill = null;
    entry.say.classList.remove('settling');
    clear(entry.say).append(h('span', { class: 'ink' }, entry.cue.text));
  }

  /** A cheer starts (or the list was redrawn, or the song moved, inside one): split and measured once. */
  function begin(entry) {
    whole(entry);
    lit.add(entry);
    // Reduce Motion: no sweep. The text stays one piece and lights at once.
    if (reducedMotion()) { entry.fill = { spans: [entry.say.firstChild], last: [], still: true }; return; }
    const chars = graphemes(entry.cue.text);
    const ink = splitInk(entry.say, chars);
    entry.fill = { ...ink, words: V.cueWordRanges(chars, entry.cue), feather: ink.size * V.FILL_FEATHER };
  }

  /** A cheer is over (or the song moved out of it): it eases back, then is one piece of text again. */
  function end(entry) {
    entry.fill = null;
    settleInk(entry.say);
    const wait = motionOptions('enter').duration;
    if (wait > 0) entry.restore = setTimeout(() => { lit.delete(entry); whole(entry); }, wait + 50);
    else { lit.delete(entry); whole(entry); }
  }

  /**
   * Every frame, with the song time the band is drawn for. Before the song starts in a video
   * that time is negative and nothing is under way, whatever the file's offset — as on the band.
   */
  function update(song) {
    if (!entries.length) return;
    if (!sorted) { entries.sort((a, b) => a.start - b.start); sorted = true; }
    const time = song < 0 ? -Infinity : cheerTime(song);
    const now = E.activeAt(entries, time);
    for (const entry of lit) if (entry.fill && !now.includes(entry)) end(entry);
    for (const entry of now) {
      if (!entry.fill) begin(entry);
      writeInk(entry.fill, entry.fill.still ? 1 : V.fillInks(entry.fill, time));
    }
  }

  return { line, reset, update };
}
