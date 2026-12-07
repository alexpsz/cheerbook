// The cheers a watcher reads in the list — under a lyric row (更多 → 观看时 → 歌词下方), or as the rows
// themselves when the chart has no lyrics: each word goes from the resting ink to the full ink, whole, the
// moment it is shouted (a cheer has no time per character, so nothing sweeps across a word as a lyric's
// fill does). The words, their times and which one is being shouted are the band's along the bottom
// (lib/editor.js's `bandItem` through `watchCues`, lib/suggest.js's `activeWord`), so both light the same
// word at the same moment. app.js asks for a cheer's words with `say()` or a row's line with `line()`, tells
// `redraw()` before it draws a list, and gives every frame's time to `update()`.
import lib from '/editor/lib.js';
import { h } from '/editor/dom.js';
import { graphemes, inkText, splitInk, paintInk, settleInk, restInk } from '/editor/app-ink.js';

/**
 * `tint(ids)` is the colour of the members a cheer names, `cheerAt(song)` the cheer time of a song time
 * (the file's offset added), `begun(song)` whether the song has started there (a video runs before it),
 * `lang(text)` the language tag of a cheer's words (null: the page's).
 */
export function setupCueFill({ tint, cheerAt, begun, lang }) {
  const { editor, lyricsview } = lib;
  // Every cheer with words in the page's list, sorted by start before the first frame reads them;
  // `filling` are the few under way, their text split into characters.
  let known = [], sorted = true;
  const filling = new Set();

  /**
   * A cheer's words as shouted, which light one word at a time, or null for a cheer without words of its own (a
   * sing-along). Only what is drawn `onPage` is lit at all: a copy made to read new words from (a change
   * of language) is plain text.
   */
  function say(cue, onPage) {
    if (!cue || !cue.text) return null;
    const node = h('span', { class: 'say', lang: lang(cue.text) }, inkText(cue.text));
    if (onPage) { known.push({ cue, start: cue.start, end: cue.end, node, fill: null }); sorted = false; }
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

  /**
   * A list is about to be drawn. The page's own (`onPage`): its cheers are gone. A copy to read new words
   * from: the page's cheers stay, each one piece of text so the copy lines up with them node for node;
   * the frame that follows fills those under way again.
   */
  function redraw(onPage) {
    for (const entry of known) { entry.fill = null; restInk(entry.node, entry.cue.text); }
    filling.clear();
    if (onPage) { known = []; sorted = true; }
  }

  /** A cheer starts (or the list was redrawn, or the song moved, inside one). Its words are split and measured once. */
  function begin(entry) {
    filling.add(entry);
    const chars = graphemes(entry.cue.text);
    const ink = splitInk(entry.node, chars);
    entry.fill = { ...ink, ...lyricsview.cueFill(chars, entry.cue) };
  }

  /** A cheer is over (or the song moved out of it): it eases back, then is one piece of text again. */
  function end(entry) {
    filling.delete(entry);
    entry.fill = null;
    settleInk(entry.node, entry.cue.text);
  }

  /** Every frame, with the song time the band is drawn for: what is under way there is under way here. */
  function update(song) {
    if (!known.length) return;
    if (!sorted) { known.sort((a, b) => a.start - b.start); sorted = true; }
    const time = cheerAt(song);
    const now = begun(song) ? editor.activeAt(known, time) : [];
    for (const entry of filling) if (!now.includes(entry)) end(entry);
    for (const entry of now) {
      if (!entry.fill) begin(entry);
      paintInk(entry.fill, true, lyricsview.cueInks, time);
    }
  }

  return { say, line, redraw, update };
}
