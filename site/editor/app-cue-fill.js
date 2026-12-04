// The cheers a watcher reads in the list — under a lyric row (更多 → 观看时 → 歌词下方), or as the rows
// themselves when the chart has no lyrics: each cheer's words fill from their resting ink to the full ink
// as they are shouted, the way a lyric line fills. The words and their times are the ones the band along
// the bottom marks (lib/editor.js's `bandItem`, through `watchCues`), so both light the same word at the
// same moment. app.js asks for a cheer's words with `say()` or a row's line with `line()`, tells
// `redraw()` before it draws a list, and gives every frame's time to `update()`.
import lib from '/editor/lib.js';
import { h, clear } from '/editor/dom.js';
import { graphemes, splitInk, paintInk, settleInk } from '/editor/app-ink.js';
import { motionOptions } from '/editor/app-motion.js';

/**
 * `tint(ids)` is the colour of the members a cheer names, `cheerAt(song)` the cheer time of a song time
 * (the file's offset added), `begun(song)` whether the song has started there (a video runs before it).
 */
export function setupCueFill({ tint, cheerAt, begun }) {
  const { editor, lyricsview } = lib;
  // Every cheer with words in the page's list, sorted by start before the first frame reads them;
  // `filling` are the few whose text is split into characters: under way, or easing back.
  let known = [], sorted = true;
  const filling = new Set();
  /** A cheer's words as one piece of text, in its resting ink. */
  const resting = text => h('span', { class: 'ink' }, text);

  /**
   * A cheer's words as shouted, or null when it has none of its own (a sing-along). Only what is drawn
   * `onPage` is filled: a copy made to read new words from (a change of language) is plain text.
   */
  function say(cue, onPage) {
    if (!cue || !cue.text) return null;
    const node = h('span', { class: 'say', lang: 'ja' }, resting(cue.text));
    if (onPage) { known.push({ cue, start: cue.start, end: cue.end, node, fill: null, restore: 0 }); sorted = false; }
    return node;
  }

  /** The cheers under a row on one line: "MIX いち！にー！ · Call ハイ！". Hidden from screen readers: the row's name says them. */
  function line(cues, onPage) {
    return h('p', { class: 'cues', 'aria-hidden': 'true' }, cues.map(cue => {
      const color = tint(cue.members);
      return h('span', { class: 'cue', dataset: { kind: cue.kind }, style: color ? { '--member': color } : undefined },
        h('span', { class: 'kind' }, cue.label), say(cue, onPage));
    }));
  }

  /** One piece of text again. Only cheers being filled are kept as characters. */
  function rest(entry) {
    clearTimeout(entry.restore);
    filling.delete(entry);
    entry.fill = null;
    entry.node.classList.remove('settling');
    clear(entry.node).append(resting(entry.cue.text));
  }

  /**
   * A list is about to be drawn. The page's own (`onPage`): its cheers are gone, and what waited on them.
   * A copy to read new words from: the page's cheers stay, each one piece of text so the copy lines up
   * with them node for node; the frame that follows fills those under way again.
   */
  function redraw(onPage) {
    for (const entry of [...filling]) rest(entry);
    if (onPage) { known = []; sorted = true; }
  }

  /** A cheer starts (or the list was redrawn, or the song moved, inside one): split and measured once. */
  function begin(entry) {
    clearTimeout(entry.restore);
    entry.node.classList.remove('settling');
    filling.add(entry);
    const chars = graphemes(entry.cue.text);
    const ink = splitInk(entry.node, chars);
    entry.fill = { ...ink, ...lyricsview.cueFill(chars, entry.cue, ink) };
  }

  /** A cheer is over (or the song moved out of it): it eases back to its resting ink, then rests. */
  function end(entry) {
    entry.fill = null;
    settleInk(entry.node);
    const wait = motionOptions('enter').duration;
    if (wait > 0) entry.restore = setTimeout(rest, wait + 50, entry);
    else rest(entry);
  }

  /** Every frame, with the song time the band is drawn for: what is under way there is under way here. */
  function update(song) {
    if (!known.length) return;
    if (!sorted) { known.sort((a, b) => a.start - b.start); sorted = true; }
    const time = cheerAt(song);
    const now = begun(song) ? editor.activeAt(known, time) : [];
    for (const entry of filling) if (entry.fill && !now.includes(entry)) end(entry);
    for (const entry of now) {
      if (!entry.fill) begin(entry);
      paintInk(entry.fill, true, lyricsview.fillInks, time);
    }
  }

  return { say, line, redraw, update };
}
