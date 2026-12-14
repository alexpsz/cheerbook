// The same cue appears below a lyric or as a row of its own on charts without lyrics.
import lib from '/editor/lib.js';
import { h } from '/editor/dom.js';
import { inkText, splitInk, paintInk, settleInk, restInk } from '/editor/app-ink.js';
/** Use the same offset and video lead-in as the band. */
export function setupCueFill({ cheerAt, begun, lang }) {
  const { editor, lyricsview } = lib,
    known = [];
  let ends = null,
    filling = new Set();
  /** Language changes draw a temporary copy. Only the on-page text follows playback. */ function say(cue, onPage) {
    if (!cue?.text) return null;
    const node = h('span', { class: 'say', lang: lang(cue.text) }, inkText(cue.text));
    if (onPage) {
      known.push({ cue, start: cue.start, end: cue.end, node, fill: null });
      ends = null;
    }
    return node;
  }
  /** The cheers under a row on one line: "MIX いち！にー！ · Call ハイ！". Hidden from screen readers: the row's name says them. */
  const line = (cues, onPage, colors) =>
    h(
      'p',
      { class: 'cues', 'aria-hidden': 'true' },
      cues.map(cue => {
        const color = colors.get(cue.members?.[0]);
        return h(
          'span',
          { class: 'cue', dataset: { kind: cue.kind }, style: color ? { '--member': color } : undefined },
          h('span', { class: 'kind' }, cue.label),
          say(cue, onPage)
        );
      })
    );
  /** Restore single text nodes before matching a translated copy against the current list. */ function redraw(onPage) {
    for (const entry of known) {
      entry.fill = null;
      restInk(entry.node, entry.cue.text);
    }
    filling.clear();
    if (onPage) known.length = 0;
  }
  function update(song) {
    if (!known.length) return;
    ends ??= lib.timeline.prefixMax(
      known.sort((a, b) => a.start - b.start),
      'end'
    );
    const time = cheerAt(song),
      now = new Set(begun(song) ? editor.activeAt(known, time, ends) : []);
    for (const entry of filling)
      if (!now.has(entry)) {
        entry.fill = null;
        settleInk(entry.node, entry.cue.text);
      }
    for (const entry of now) {
      entry.fill ??= splitInk(entry.node, entry.cue.text, chars => lyricsview.cueFill(chars, entry.cue));
      paintInk(entry.fill, true, time);
    }
    filling = now;
  }
  return { say, line, redraw, update };
}
