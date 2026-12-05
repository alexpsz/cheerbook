'use strict';
// Rules of the web editor's layout and watching mode that are the page's own (the lyric list itself
// follows Liveglow, lib/lyricsview.js). Pure: no DOM.
const { eventName, eventTitle, watchCues } = require('./editor');

/**
 * What a row of the watching list says of a cheer when the cheers are the whole list (no lyrics), shown
 * and read out alike: the name it really has (`name`, '' when none) and all its words with the members'
 * names filled in (`text`, the words the row fills as they are shouted). The shortened title ("提示：" and
 * eight characters, a MIX's first two words) is for places with no room, never for this list; it stands
 * in only for a cheer without words, and then the name is not said twice.
 */
function watchRow(event, chart, library) {
  const name = eventName(event, library);
  const text = watchCues([{ event }], chart, { library })[0]?.text || eventTitle(event, chart, library);
  return { name: name === text ? '' : name, text };
}

// The bench is the two-column arrangement, the page the stacked one. Changing from one to the other
// needs this much to spare, so a browser toolbar sliding in and out does not flip the arrangement.
const BENCH_MARGIN = 16;

/** Whether the bench's columns and rows fit. A page needs the margin before returning to the bench; a bench yields as soon as it stops fitting. */
function fitsBench(width, height, requiredWidth, requiredHeight, previous) {
  const margin = previous === 'page' ? BENCH_MARGIN : 0;
  return width >= requiredWidth + margin && height >= requiredHeight + margin;
}

// Over the list the player must be at least this many times as wide as beside it, or the gain is not
// worth turning the list into a strip: about 1200px of window width and under.
const STACK_GAIN = 1.5;

/**
 * Watching with a player in a window where the bench fits: whether the player goes over the list
 * instead. Beside the list it gets the width the list leaves (`beside`); over it, the whole width
 * (`full`). It goes over when that is `STACK_GAIN` times as wide and the list below still keeps `list`
 * of the `room` (heights in px): a tablet held upright. Sideways the height runs out first, and a wide
 * desktop window gains too little. `room` is counted without the timing controls: opening them takes
 * height from the list, never the arrangement from the page. `list` is what makes the choice worth it,
 * well above the few lines a page that has no other arrangement keeps. Once over the list (`stacked`)
 * the player stays without the margin.
 */
function stacksPlayer({ full, beside, room, list, stacked }) {
  return full >= beside * STACK_GAIN && room >= full * 9 / 16 + list + (stacked ? 0 : BENCH_MARGIN);
}

/**
 * Where a menu opens by its button so that it never lies over the player. `left` puts it against the
 * button (`start`: their left edges together, else their right edges) and inside the window; `ceiling`
 * and `floor` bound it: the whole window, or, where it would cross the player's columns, a strip above or
 * below the player. It keeps to its button's side when its height (`needs`) fits there. One too tall for
 * that side would only scroll in a slit: it takes the taller strip, as does the menu of a button level
 * with the player, which has no side of its own.
 * Within those bounds it opens from its button's edge, downwards (`top`) or with `up` upwards (`bottom`),
 * and has what is left from there (`height`), but never less than 120px of a strip that has them: then it
 * lies over its button. All in px of the window (`viewport` is its size, `frame` the player's box, `width`
 * the menu's). The video's own "⋯" menu is placed by another rule (it always stays against its button).
 */
function menuRoom({ anchor, frame, viewport, width, start = false, up = false, needs = 0, gap = 8 }) {
  const left = Math.max(gap, Math.min(viewport.width - width - gap, start ? anchor.left : anchor.right - width));
  let ceiling = gap, floor = viewport.height - gap;
  if (frame.width > 0 && left < frame.right && left + width > frame.left) {
    const above = frame.top - gap, below = frame.bottom + gap;
    const taller = floor - below >= above - ceiling ? 'below' : 'above';
    const side = anchor.top >= frame.bottom && floor - below >= needs ? 'below' : anchor.bottom <= frame.top && above - ceiling >= needs ? 'above' : taller;
    if (side === 'below') ceiling = Math.max(ceiling, below); else floor = Math.min(floor, above);
  }
  const least = Math.min(120, Math.max(0, floor - ceiling));
  const bottom = up ? Math.min(floor, Math.max(ceiling + least, anchor.top - 6)) : undefined;
  const top = up ? undefined : Math.max(ceiling, Math.min(floor - least, anchor.bottom + 6));
  return { left, ceiling, floor, top, bottom, height: Math.max(0, up ? bottom - ceiling : floor - top) };
}

module.exports = { watchRow, fitsBench, stacksPlayer, menuRoom };
