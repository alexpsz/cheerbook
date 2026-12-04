// The cheers a watcher reads in the list — under a lyric row (更多 → 观看时 → 歌词下方), or as the rows
// themselves when the chart has no lyrics: each cheer's words fill from their resting ink to the full ink
// as they are shouted, the way a lyric line fills. The words and their times are the ones the band along
// the bottom marks (lib/editor.js's `bandItem`, through `watchCues`), so both light the same word at the
// same moment. app.js asks for a cheer's words with `say()` or a row's line with `line()`, tells
// `redraw()` before it draws a list, and gives every frame's time to `update()`.
import lib from '/editor/lib.js';
import { h } from '/editor/dom.js';
import { graphemes, inkText, splitInk, wholeInk, paintInk, settleInk, restInk } from '/editor/app-ink.js';

/**
 * `tint(ids)` is the colour of the members a cheer names, `cheerAt(song)` the cheer time of a song time
 * (the file's offset added), `begun(song)` whether the song has started there (a video runs before it).
 */
export function setupCueFill({ tint, cheerAt, begun }) {
  const { editor, lyricsview } = lib;
  // Every cheer with words in the page's list, sorted by start before the first frame reads them;
  // `filling` are the few under way, their text split into characters.
  let known = [], sorted = true;
  const filling = new Set();

  /** Every mark at the full ink: what a text without words of its own shows while its cheer is under way. */
  const lit = fill => fill.spans.map(() => 1);

  /**
   * What a row shows of a cheer (`shown`; its words as shouted unless the caller shows something else),
   * or null for a cheer without words of its own (a sing-along). The words fill one by one. Anything
   * else — the cheer's name, a shortened text — has no words to follow: it is lit whole while the cheer
   * is under way and eases back after, never split. Only what is drawn `onPage` is lit at all: a copy
   * made to read new words from (a change of language) is plain text.
   */
  function say(cue, onPage, shown = cue && cue.text) {
    if (!cue || !cue.text) return null;
    const node = h('span', { class: 'say', lang: 'ja' }, inkText(shown));
    if (onPage) { known.push({ cue, shown, start: cue.start, end: cue.end, node, fill: null }); sorted = false; }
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
    for (const entry of known) { entry.fill = null; restInk(entry.node, entry.shown); }
    filling.clear();
    if (onPage) { known = []; sorted = true; }
  }

  /**
   * A cheer starts (or the list was redrawn, or the song moved, inside one). Its words are split and
   * measured once; a row showing something else stays one piece.
   */
  function begin(entry) {
    filling.add(entry);
    if (entry.shown !== entry.cue.text) { entry.fill = { ...wholeInk(entry.node), inksAt: lit }; return; }
    const chars = graphemes(entry.cue.text);
    const ink = splitInk(entry.node, chars);
    entry.fill = { ...ink, ...lyricsview.cueFill(chars, entry.cue, ink), inksAt: lyricsview.fillInks };
  }

  /** A cheer is over (or the song moved out of it): it eases back, then is one piece of text again. */
  function end(entry) {
    filling.delete(entry);
    entry.fill = null;
    settleInk(entry.node, entry.shown);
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
      paintInk(entry.fill, true, entry.fill.inksAt, time);
    }
  }

  return { say, line, redraw, update };
}
