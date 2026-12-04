'use strict';
// Rules of the web editor's layout and watching mode that are the page's own (the lyric list itself
// follows Liveglow, lib/lyricsview.js). Pure: no DOM.
const { eventName, eventTitle, watchCues } = require('./editor');

/**
 * What the watching list calls a cheer when the cheers are the whole list (no lyrics): the name it
 * really has, else all its words with the members' names filled in. The shortened title ("提示：" and
 * eight characters, a MIX's first two words) is for places with no room, never for this list.
 */
function watchTitle(event, chart, library) {
  return eventName(event, library) || watchCues([{ event }], chart, { library })[0]?.text || eventTitle(event, chart, library);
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

module.exports = { watchTitle, fitsBench, stacksPlayer };
